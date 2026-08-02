import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import dayjs = require('dayjs');
import { DataSource, FindOptionsWhere, Repository } from 'typeorm';
import { SafetyHazard, HazardTimelineEntry } from '../models/hazard.entity';
import { SafetyIncident } from '../models/incident.entity';
import { InspectionItem } from '../models/inspectionItem.entity';
import { SafetyInspection } from '../models/inspection.entity';
import {
  HazardLevel,
  HazardStatus,
  IncidentCategory,
  IncidentStatus,
  SeverityLevel,
} from '../types/enums';

const DEFAULT_DEADLINE_DAYS = 3;
const ESCALATION_OVERDUE_DAYS = 3;
const UNREGISTERED_SITE = '未登记';
const INCIDENT_TITLE_PREFIX = '超期隐患升级：';
const INCIDENT_TITLE_MAX_LENGTH = 160;
const INCIDENT_AREA_MAX_LENGTH = 120;
const INCIDENT_SITE_MAX_LENGTH = 120;

const HAZARD_LEVEL_TO_SEVERITY: Record<HazardLevel, SeverityLevel> = {
  [HazardLevel.Low]: SeverityLevel.Minor,
  [HazardLevel.Medium]: SeverityLevel.Moderate,
  [HazardLevel.High]: SeverityLevel.Major,
  [HazardLevel.Critical]: SeverityLevel.Fatal,
};

export interface HazardListQuery {
  status?: HazardStatus;
  level?: HazardLevel;
  keyword?: string;
  page?: number;
  pageSize?: number;
}

export interface HazardReviewPayload {
  approved: boolean;
  reason?: string;
}

@Injectable()
export class HazardService {
  constructor(
    @InjectRepository(SafetyHazard)
    private readonly hazardRepository: Repository<SafetyHazard>,
    @InjectRepository(SafetyIncident)
    private readonly incidentRepository: Repository<SafetyIncident>,
    private readonly dataSource: DataSource,
  ) {}

  async list(query: HazardListQuery) {
    const page = Number(query.page ?? 1);
    const pageSize = Number(query.pageSize ?? 20);
    const where: FindOptionsWhere<SafetyHazard> = {};

    if (query.status) where.status = query.status;
    if (query.level) where.level = query.level;

    const qb = this.hazardRepository
      .createQueryBuilder('hazard')
      .where(where);

    if (query.keyword) {
      qb.andWhere('(hazard.title LIKE :keyword OR hazard.description LIKE :keyword)', {
        keyword: `%${query.keyword}%`,
      });
    }

    qb.orderBy('hazard.createdAt', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize);

    const [items, total] = await qb.getManyAndCount();
    return {
      items: items.map((item) => this.decorate(item)),
      total,
      page,
      pageSize,
    };
  }

  async getById(id: number) {
    const hazard = await this.hazardRepository.findOne({ where: { id } });
    if (!hazard) throw new NotFoundException('隐患不存在');
    return this.decorate(hazard);
  }

  private async requireEntity(id: number) {
    const hazard = await this.hazardRepository.findOne({ where: { id } });
    if (!hazard) throw new NotFoundException('隐患不存在');
    return hazard;
  }

  async assign(
    id: number,
    payload: { assigneeId: number; deadlineDays?: number; note?: string },
    actorId: number,
  ) {
    const hazard = await this.requireEntity(id);
    if (hazard.status !== HazardStatus.PendingAssignment) {
      throw new BadRequestException('仅待指派的隐患可指派整改人');
    }

    if (!Number.isInteger(payload.assigneeId) || payload.assigneeId <= 0) {
      throw new BadRequestException('请选择有效的整改责任人');
    }

    const days = payload.deadlineDays ?? DEFAULT_DEADLINE_DAYS;
    if (!Number.isInteger(days) || days < 0) {
      throw new BadRequestException('整改期限必须为非负整数（自然日）');
    }

    const now = new Date();
    hazard.assigneeId = payload.assigneeId;
    hazard.deadline = dayjs(now).add(days, 'day').format('YYYY-MM-DD');
    hazard.status = HazardStatus.Rectifying;
    hazard.returnReason = null;
    hazard.rectificationNote = null;
    hazard.rectificationPhotoUrls = null;
    hazard.submittedAt = null;
    hazard.reviewerId = null;
    hazard.closedAt = null;
    hazard.timeline = [
      ...hazard.timeline,
      {
        at: now.toISOString(),
        label: `已指派整改人 #${payload.assigneeId}，期限 ${days} 个自然日（截止 ${hazard.deadline}）`,
        actorId,
        note: payload.note,
      },
    ];
    return this.decorate(await this.hazardRepository.save(hazard));
  }

  async submitRectification(
    id: number,
    payload: { rectificationNote: string; photoUrls?: string[] },
    actorId: number,
  ) {
    const hazard = await this.requireEntity(id);
    if (hazard.status !== HazardStatus.Rectifying) {
      throw new BadRequestException('仅整改中的隐患可提交整改说明');
    }
    if (!payload.rectificationNote?.trim()) {
      throw new BadRequestException('整改说明不能为空');
    }

    const now = new Date();
    hazard.rectificationNote = payload.rectificationNote.trim();
    hazard.rectificationPhotoUrls = payload.photoUrls ?? [];
    hazard.submittedAt = now;
    hazard.status = HazardStatus.PendingReview;
    hazard.timeline = [
      ...hazard.timeline,
      {
        at: now.toISOString(),
        label: '整改说明已提交，等待复核',
        actorId,
        note: payload.rectificationNote.trim(),
      },
    ];
    return this.decorate(await this.hazardRepository.save(hazard));
  }

  async review(
    id: number,
    payload: HazardReviewPayload,
    actorId: number,
  ) {
    const hazard = await this.requireEntity(id);
    if (hazard.status !== HazardStatus.PendingReview) {
      throw new BadRequestException('仅待复核的隐患可进行复核');
    }

    const now = new Date();
    if (payload.approved) {
      hazard.status = HazardStatus.Closed;
      hazard.reviewerId = actorId;
      hazard.closedAt = now;
      hazard.returnReason = null;
      hazard.timeline = [
        ...hazard.timeline,
        {
          at: now.toISOString(),
          label: '复核通过，隐患已关闭',
          actorId,
          note: payload.reason,
        },
      ];
    } else {
      if (!payload.reason?.trim()) {
        throw new BadRequestException('退回整改必须填写原因');
      }
      hazard.status = HazardStatus.Rectifying;
      hazard.returnReason = payload.reason.trim();
      hazard.reviewerId = actorId;
      hazard.submittedAt = null;
      hazard.timeline = [
        ...hazard.timeline,
        {
          at: now.toISOString(),
          label: '复核未通过，退回整改',
          actorId,
          note: payload.reason.trim(),
        },
      ];
    }
    return this.decorate(await this.hazardRepository.save(hazard));
  }

  async escalateOverdue(actorId: number) {
    const hazards = await this.hazardRepository.find();
    // 仅处理"未关闭且已超期 3 个自然日及以上"的隐患；
    // 其中已升级（含重开后再次超期）的隐患按"同一隐患只升级一次"规则可见地跳过，
    // 不得在候选阶段被静默过滤，避免重复升级被无提示吞掉。
    const overdueHazards = hazards.filter(
      (hazard) =>
        hazard.status !== HazardStatus.Closed &&
        !!hazard.deadline &&
        dayjs().diff(dayjs(hazard.deadline), 'day') >= ESCALATION_OVERDUE_DAYS,
    );
    const results: Array<{ hazardId: number; incidentId: number }> = [];
    const errors: Array<{ hazardId: number; message: string }> = [];
    const skipped: Array<{ hazardId: number; reason: string }> = [];

    for (const hazard of overdueHazards) {
      if (hazard.escalationIncidentId) {
        // 已升级（含重开后保留关联再次超期）：可见跳过，不重复升级，不静默吞掉
        skipped.push({
          hazardId: hazard.id,
          reason: `该隐患已升级为安全事件 #${hazard.escalationIncidentId}，按规则同一隐患只升级一次，不得再次升级`,
        });
        continue;
      }
      try {
        const result = await this.escalateOne(hazard.id, actorId);
        if (result?.escalationIncidentId) {
          results.push({ hazardId: hazard.id, incidentId: result.escalationIncidentId });
        }
      } catch (error) {
        if (this.isAlreadyEscalatedError(error) || this.isConflictError(error)) {
          // 并发抢先已升级：可见跳过，不计入新增
          skipped.push({
            hazardId: hazard.id,
            reason: (error as Error).message ?? '该隐患已升级，不得重复升级',
          });
          continue;
        }
        // 任何其它失败都返回可见错误，不静默当作已升级
        errors.push({ hazardId: hazard.id, message: (error as Error).message ?? '升级失败' });
      }
    }
    return {
      escalatedCount: results.length,
      items: results,
      ...(skipped.length ? { skipped } : {}),
      ...(errors.length ? { errors } : {}),
    };
  }

  private isConflictError(error: unknown): boolean {
    return (error as { status?: number })?.status === 409;
  }

  private isAlreadyEscalatedError(error: unknown): boolean {
    const err = error as { code?: string; message?: string };
    if (err?.code === 'ER_DUP_ENTRY' || err?.code === '23505') return true;
    const message = err?.message ?? '';
    return /Duplicate entry|ER_DUP_ENTRY|unique constraint|UNIQUE constraint/i.test(message);
  }

  private truncate(value: string, max: number): string {
    const chars = Array.from(value);
    if (chars.length <= max) return value;
    const ellipsis = '…';
    const keep = Math.max(0, max - ellipsis.length);
    return chars.slice(0, keep).join('') + ellipsis;
  }

  private buildIncidentTitle(hazardTitle: string): string {
    const prefix = INCIDENT_TITLE_PREFIX;
    const budget = INCIDENT_TITLE_MAX_LENGTH - Array.from(prefix).length;
    const ellipsis = '…';
    const titleChars = Array.from(hazardTitle);
    if (Array.from(prefix).length + titleChars.length <= INCIDENT_TITLE_MAX_LENGTH) {
      return `${prefix}${hazardTitle}`;
    }
    const keep = Math.max(0, budget - Array.from(ellipsis).length);
    return `${prefix}${titleChars.slice(0, keep).join('')}${ellipsis}`;
  }

  async escalateOne(id: number, actorId: number) {
    try {
      return await this.dataSource.transaction(async (manager) => {
        const hazard = await manager.findOne(SafetyHazard, {
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!hazard) throw new NotFoundException('隐患不存在');

        if (hazard.escalationIncidentId) {
          throw new ConflictException(
            `该隐患已升级为安全事件 #${hazard.escalationIncidentId}，按规则同一隐患只升级一次，不得再次升级`,
          );
        }
        if (!this.isEscalationCandidate(hazard)) {
          throw new BadRequestException('该隐患未关闭且超期未满 3 个自然日，不符合升级条件');
        }

        const now = new Date();
        const severity = HAZARD_LEVEL_TO_SEVERITY[hazard.level];
        const sourceInspection = hazard.sourceInspectionId
          ? await manager.findOne(SafetyInspection, { where: { id: hazard.sourceInspectionId } })
          : null;
        const site = this.truncate(UNREGISTERED_SITE, INCIDENT_SITE_MAX_LENGTH);
        const area = this.truncate(
          sourceInspection?.area?.trim() || UNREGISTERED_SITE,
          INCIDENT_AREA_MAX_LENGTH,
        );

        const incident = manager.create(SafetyIncident, {
          title: this.buildIncidentTitle(hazard.title),
          description:
            `隐患（#${hazard.id}）超期未关闭已达 ${ESCALATION_OVERDUE_DAYS} 个自然日及以上，自动升级为安全事件。\n` +
            `来源检查：#${hazard.sourceInspectionId}；检查项：${hazard.sourceItemId ? `#${hazard.sourceItemId}` : '未关联'}；` +
            `等级：${hazard.level}；责任人：${hazard.assigneeId ? `#${hazard.assigneeId}` : '未指派'}；` +
            `整改期限：${hazard.deadline ?? '未设置'}。\n` +
            `${hazard.description ?? ''}`,
          occurredAt: now,
          site,
          area,
          severity,
          category: IncidentCategory.Other,
          involvedWorkerIds: hazard.assigneeId ? [hazard.assigneeId] : [],
          photoUrls: [],
          status: IncidentStatus.Reported,
          correctiveAction: null,
          correctiveDeadline: null,
          reporterId: actorId,
          sourceHazardId: hazard.id,
          sourceInspectionId: hazard.sourceInspectionId,
          timeline: [
            {
              at: now.toISOString(),
              label: `超期隐患升级生成（隐患 #${hazard.id}）`,
              actorId,
              note: `来源检查 #${hazard.sourceInspectionId}，超期截止 ${hazard.deadline ?? '未设置'}`,
            },
          ],
        });
        const savedIncident = await manager.save(incident);

        hazard.escalationIncidentId = savedIncident.id;
        hazard.escalatedAt = now;
        hazard.timeline = [
          ...hazard.timeline,
          {
            at: now.toISOString(),
            label: `超期未关闭已升级为安全事件 #${savedIncident.id}`,
            actorId,
            note: `严重等级：${severity}`,
          } as HazardTimelineEntry,
        ];
        const savedHazard = await manager.save(hazard);
        return this.decorate(savedHazard);
      });
    } catch (error) {
      if (this.isAlreadyEscalatedError(error)) {
        const existing = await this.hazardRepository.findOne({ where: { id } });
        if (existing?.escalationIncidentId) {
          // 并发场景下另一事务已完成升级，返回可见冲突，不静默当作本次升级成功
          throw new ConflictException(
            `该隐患已升级为安全事件 #${existing.escalationIncidentId}，按规则同一隐患只升级一次，不得再次升级`,
          );
        }
      }
      throw error;
    }
  }

  private isEscalationCandidate(hazard: SafetyHazard) {
    if (hazard.status === HazardStatus.Closed) return false;
    if (hazard.escalationIncidentId) return false;
    if (!hazard.deadline) return false;
    return dayjs().diff(dayjs(hazard.deadline), 'day') >= ESCALATION_OVERDUE_DAYS;
  }

  async syncFromInspection(
    inspection: SafetyInspection,
    items: InspectionItem[],
    inspectorId: number,
  ) {
    const failedItems = items.filter((item) => !item.passed);
    const existingHazards = await this.hazardRepository.find({
      where: { sourceInspectionId: inspection.id },
    });
    const results: SafetyHazard[] = [];

    for (const item of failedItems) {
      const byId = existingHazards.find(
        (h) => item.id != null && h.sourceItemId === item.id,
      );
      const byName = existingHazards.find((h) => h.title === item.name);
      const existing = byId ?? byName;

      if (existing) {
        if (existing.status === HazardStatus.Closed) {
          results.push(await this.reopen(existing, item, inspectorId));
        } else {
          results.push(existing);
        }
      } else {
        results.push(await this.createFromItem(inspection, item, inspectorId));
      }
    }
    return results;
  }

  private async createFromItem(
    inspection: SafetyInspection,
    item: InspectionItem,
    inspectorId: number,
  ) {
    const now = new Date();
    const hazard = this.hazardRepository.create({
      title: item.name,
      description: item.remark ?? `来源检查：${inspection.name}（${inspection.area}）`,
      level: item.level ?? HazardLevel.Medium,
      status: HazardStatus.PendingAssignment,
      sourceInspectionId: inspection.id,
      sourceItemId: item.id ?? null,
      inspectorId,
      assigneeId: null,
      reviewerId: null,
      deadline: null,
      rectificationNote: null,
      rectificationPhotoUrls: null,
      submittedAt: null,
      closedAt: null,
      returnReason: null,
      timeline: [
        {
          at: now.toISOString(),
          label: '检查未通过，隐患已自动生成',
          actorId: inspectorId,
          note: item.remark ?? undefined,
        },
      ],
    });
    return this.hazardRepository.save(hazard);
  }

  private async reopen(
    hazard: SafetyHazard,
    item: InspectionItem,
    actorId: number,
  ) {
    const now = new Date();
    hazard.status = HazardStatus.PendingAssignment;
    hazard.level = item.level ?? hazard.level;
    hazard.sourceItemId = item.id ?? hazard.sourceItemId;
    hazard.assigneeId = null;
    hazard.reviewerId = null;
    hazard.deadline = null;
    hazard.rectificationNote = null;
    hazard.rectificationPhotoUrls = null;
    hazard.submittedAt = null;
    hazard.closedAt = null;
    hazard.returnReason = null;
    // 按"同一隐患只升级一次"规则：重开不清除升级关联与标记，
    // 保持 escalationIncidentId/escalatedAt 不变，事件与隐患双向关联继续一致。
    const entries: HazardTimelineEntry[] = [
      {
        at: now.toISOString(),
        label: '复查不合格，隐患重新打开',
        actorId,
        note: item.remark ?? undefined,
      },
    ];
    if (hazard.escalationIncidentId) {
      entries.push({
        at: now.toISOString(),
        label: `重开后保留原升级关联（安全事件 #${hazard.escalationIncidentId}），不再重复升级`,
        actorId,
      });
    }
    hazard.timeline = [...hazard.timeline, ...entries];
    return this.hazardRepository.save(hazard);
  }

  private decorate(hazard: SafetyHazard) {
    const today = dayjs().format('YYYY-MM-DD');
    const overdue =
      hazard.status !== HazardStatus.Closed &&
      !!hazard.deadline &&
      hazard.deadline < today;
    return { ...hazard, overdue, escalated: !!hazard.escalationIncidentId };
  }

  async dashboardStats() {
    const hazards = await this.hazardRepository.find();
    const statusCounts = Object.values(HazardStatus).map((status) => ({
      status,
      count: hazards.filter((hazard) => hazard.status === status).length,
    }));
    const today = dayjs().format('YYYY-MM-DD');
    const overdueCount = hazards.filter(
      (hazard) =>
        hazard.status !== HazardStatus.Closed &&
        !!hazard.deadline &&
        hazard.deadline < today,
    ).length;
    const escalatedCount = hazards.filter(
      (hazard) => !!hazard.escalationIncidentId,
    ).length;
    return {
      total: hazards.length,
      statusCounts,
      overdueCount,
      escalatedCount,
      pendingAssignment: hazards.filter(
        (hazard) => hazard.status === HazardStatus.PendingAssignment,
      ).length,
      pendingReview: hazards.filter(
        (hazard) => hazard.status === HazardStatus.PendingReview,
      ).length,
    };
  }
}
