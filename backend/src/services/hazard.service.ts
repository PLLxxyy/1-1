import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, FindOptionsWhere, Repository } from 'typeorm';
import dayjs = require('dayjs');
import { SafetyHazard } from '../models/hazard.entity';
import { SafetyIncident } from '../models/incident.entity';
import { SafetyInspection } from '../models/inspection.entity';
import { InspectionItem } from '../models/inspectionItem.entity';
import { HazardStatus, IncidentCategory, IncidentStatus, SeverityLevel } from '../types/enums';

export interface HazardListQuery {
  status?: HazardStatus;
  level?: SeverityLevel;
  page?: number;
  pageSize?: number;
}

export interface HazardView extends SafetyHazard {
  isOverdue: boolean;
}

@Injectable()
export class HazardService {
  private readonly logger = new Logger(HazardService.name);
  private static readonly INCIDENT_TITLE_MAX = 160;
  private static readonly ESCALATION_PREFIX = '[隐患升级] ';

  constructor(
    @InjectRepository(SafetyHazard)
    private readonly hazardRepository: Repository<SafetyHazard>,
    @InjectRepository(SafetyIncident)
    private readonly incidentRepository: Repository<SafetyIncident>,
    private readonly dataSource: DataSource,
  ) {}

  async list(query: HazardListQuery): Promise<{ items: HazardView[]; total: number; page: number; pageSize: number }> {
    const page = Number(query.page ?? 1);
    const pageSize = Number(query.pageSize ?? 20);
    const where: FindOptionsWhere<SafetyHazard> = {};

    if (query.status) where.status = query.status;
    if (query.level) where.level = query.level;

    const [items, total] = await this.hazardRepository.findAndCount({
      where,
      order: { createdAt: 'DESC' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });

    return { items: items.map((h) => this.decorate(h)), total, page, pageSize };
  }

  async getById(id: number): Promise<HazardView> {
    const hazard = await this.hazardRepository.findOne({ where: { id } });
    if (!hazard) throw new NotFoundException('隐患不存在');
    return this.decorate(hazard);
  }

  async generateFromInspection(inspection: SafetyInspection, failedItems: InspectionItem[]): Promise<SafetyHazard[]> {
    const results: SafetyHazard[] = [];

    for (const item of failedItems) {
      const existing = await this.hazardRepository.findOne({
        where: {
          sourceInspectionId: inspection.id,
          sourceItemName: item.name,
        },
      });

      if (existing) {
        if (existing.status !== HazardStatus.Closed) {
          continue;
        }
        existing.status = HazardStatus.PendingAssign;
        existing.assigneeId = null;
        existing.deadline = null;
        existing.rectificationNote = null;
        existing.rectificationPhotoUrls = null;
        existing.reviewNote = null;
        existing.reopenCount += 1;
        existing.timeline = [
          ...(existing.timeline ?? []),
          {
            at: new Date().toISOString(),
            label: '复查不合格，隐患重新打开',
            actorId: inspection.inspectorId,
            note: item.remark ?? undefined,
          },
        ];
        results.push(await this.hazardRepository.save(existing));
      } else {
        const hazard = this.hazardRepository.create({
          title: item.name,
          description: item.remark ?? null,
          sourceInspectionId: inspection.id,
          sourceItemName: item.name,
          area: inspection.area,
          level: SeverityLevel.Minor,
          inspectorId: inspection.inspectorId,
          assigneeId: null,
          deadline: null,
          status: HazardStatus.PendingAssign,
          rectificationNote: null,
          rectificationPhotoUrls: null,
          reviewNote: null,
          reopenCount: 0,
          timeline: [
            {
              at: new Date().toISOString(),
              label: '检查未通过，隐患已生成',
              actorId: inspection.inspectorId,
              note: item.remark ?? undefined,
            },
          ],
        });
        results.push(await this.hazardRepository.save(hazard));
      }
    }

    return results;
  }

  async assign(
    id: number,
    payload: { assigneeId: number; deadline: string; level?: SeverityLevel },
    actorId: number,
  ): Promise<HazardView> {
    const hazard = await this.getById(id);
    if (hazard.status !== HazardStatus.PendingAssign && hazard.status !== HazardStatus.Rectifying) {
      throw new BadRequestException('当前状态不允许指派');
    }
    if (!payload.assigneeId) throw new BadRequestException('整改责任人不能为空');
    if (!payload.deadline) throw new BadRequestException('整改期限不能为空');

    hazard.assigneeId = payload.assigneeId;
    hazard.deadline = payload.deadline;
    if (payload.level) hazard.level = payload.level;
    hazard.status = HazardStatus.Rectifying;
    hazard.timeline = [
      ...(hazard.timeline ?? []),
      {
        at: new Date().toISOString(),
        label: `已指派整改人 #${payload.assigneeId}，期限至 ${payload.deadline}`,
        actorId,
      },
    ];
    return this.decorate(await this.hazardRepository.save(hazard));
  }

  async submitRectification(
    id: number,
    payload: { rectificationNote: string; rectificationPhotoUrls?: string[] },
    actorId: number,
  ): Promise<HazardView> {
    const hazard = await this.getById(id);
    if (hazard.status !== HazardStatus.Rectifying) {
      throw new BadRequestException('当前状态不允许提交整改');
    }
    if (!payload.rectificationNote?.trim()) {
      throw new BadRequestException('整改说明不能为空');
    }

    hazard.rectificationNote = payload.rectificationNote;
    hazard.rectificationPhotoUrls = payload.rectificationPhotoUrls ?? [];
    hazard.status = HazardStatus.PendingReview;
    hazard.timeline = [
      ...(hazard.timeline ?? []),
      {
        at: new Date().toISOString(),
        label: '整改说明已提交，待复核',
        actorId,
        note: payload.rectificationNote,
      },
    ];
    return this.decorate(await this.hazardRepository.save(hazard));
  }

  async review(
    id: number,
    payload: { approved: boolean; note?: string },
    actorId: number,
  ): Promise<HazardView> {
    const hazard = await this.getById(id);
    if (hazard.status !== HazardStatus.PendingReview) {
      throw new BadRequestException('当前状态不允许复核');
    }

    if (payload.approved) {
      hazard.status = HazardStatus.Closed;
      hazard.reviewNote = payload.note ?? '复核通过';
      hazard.timeline = [
        ...(hazard.timeline ?? []),
        {
          at: new Date().toISOString(),
          label: '复核通过，隐患已关闭',
          actorId,
          note: payload.note,
        },
      ];
    } else {
      if (!payload.note?.trim()) {
        throw new BadRequestException('退回必须填写原因');
      }
      hazard.status = HazardStatus.Rectifying;
      hazard.reviewNote = payload.note;
      hazard.timeline = [
        ...(hazard.timeline ?? []),
        {
          at: new Date().toISOString(),
          label: '复核退回，需继续整改',
          actorId,
          note: payload.note,
        },
      ];
    }
    return this.decorate(await this.hazardRepository.save(hazard));
  }

  async escalateOverdue(actorId: number): Promise<{
    escalated: number;
    skipped: number;
    failed: number;
    incidentIds: number[];
    errors: Array<{ hazardId: number; reason: string }>;
  }> {
    const threshold = dayjs().subtract(3, 'day').format('YYYY-MM-DD');

    const candidates = await this.hazardRepository
      .createQueryBuilder('hazard')
      .where('hazard.status != :closed', { closed: HazardStatus.Closed })
      .andWhere('hazard.escalatedIncidentId IS NULL')
      .andWhere('hazard.deadline IS NOT NULL')
      .andWhere('hazard.deadline <= :threshold', { threshold })
      .getMany();

    if (candidates.length === 0) {
      return { escalated: 0, skipped: 0, failed: 0, incidentIds: [], errors: [] };
    }

    const incidentIds: number[] = [];
    const errors: Array<{ hazardId: number; reason: string }> = [];
    let escalated = 0;
    let skipped = 0;

    for (const candidate of candidates) {
      try {
        const result = await this.escalateOne(candidate.id, actorId);
        if (result.skipped) {
          skipped += 1;
          this.logger.log(`隐患 #${candidate.id} 已被其它进程升级，跳过`);
        } else {
          incidentIds.push(result.incidentId);
          escalated += 1;
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.logger.error(`隐患 #${candidate.id} 升级失败: ${reason}`, error instanceof Error ? error.stack : undefined);
        errors.push({ hazardId: candidate.id, reason });
      }
    }

    return { escalated, skipped, failed: errors.length, incidentIds, errors };
  }

  private async escalateOne(
    hazardId: number,
    actorId: number,
  ): Promise<{ incidentId: number; skipped: boolean }> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const hazard = await queryRunner.manager.findOne(SafetyHazard, {
        where: { id: hazardId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!hazard) {
        throw new NotFoundException(`隐患 #${hazardId} 不存在`);
      }

      if (hazard.status === HazardStatus.Closed) {
        await queryRunner.rollbackTransaction();
        return { incidentId: 0, skipped: true };
      }

      if (hazard.escalatedIncidentId !== null) {
        await queryRunner.rollbackTransaction();
        return { incidentId: hazard.escalatedIncidentId, skipped: true };
      }

      if (!hazard.deadline) {
        await queryRunner.rollbackTransaction();
        return { incidentId: 0, skipped: true };
      }

      const now = new Date();
      const nowIso = now.toISOString();
      const title = this.buildEscalationTitle(hazard.title);
      const area = this.truncate(hazard.area, 160);

      const incident = queryRunner.manager.create(SafetyIncident, {
        title,
        description: hazard.description
          ? `超期未整改自动升级。原始描述：${hazard.description}`
          : '超期未整改自动升级。',
        occurredAt: now,
        site: '城东综合体项目',
        area,
        severity: hazard.level,
        category: IncidentCategory.Other,
        involvedWorkerIds: hazard.assigneeId ? [hazard.assigneeId] : [],
        photoUrls: [],
        status: IncidentStatus.Reported,
        correctiveAction: null,
        correctiveDeadline: null,
        reporterId: actorId,
        sourceHazardId: hazard.id,
        timeline: [
          {
            at: nowIso,
            label: `隐患 #${hazard.id} 超期升级，自动生成事件`,
            actorId,
            note: `来源隐患：${hazard.title}（超期截止 ${hazard.deadline}）`,
          },
        ],
      });

      let savedIncident: SafetyIncident;
      try {
        savedIncident = await queryRunner.manager.save(incident);
      } catch (saveError) {
        if (this.isDuplicateKeyError(saveError)) {
          await queryRunner.rollbackTransaction();
          this.logger.warn(`隐患 #${hazard.id} 的升级事件已存在（唯一索引兜底），跳过`);
          return { incidentId: 0, skipped: true };
        }
        throw saveError;
      }

      hazard.escalatedAt = now;
      hazard.escalatedIncidentId = savedIncident.id;
      hazard.timeline = [
        ...(hazard.timeline ?? []),
        {
          at: nowIso,
          label: `超期未关闭已升级为安全事件 #${savedIncident.id}`,
          actorId,
          note: `截止日期 ${hazard.deadline}，超期 3 天以上自动升级`,
        },
      ];
      await queryRunner.manager.save(hazard);

      await queryRunner.commitTransaction();
      return { incidentId: savedIncident.id, skipped: false };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  private buildEscalationTitle(hazardTitle: string): string {
    const prefix = HazardService.ESCALATION_PREFIX;
    const max = HazardService.INCIDENT_TITLE_MAX;
    const available = max - this.charLength(prefix);
    if (this.charLength(hazardTitle) <= available) {
      return `${prefix}${hazardTitle}`;
    }
    const ellipsis = '...';
    const truncated = this.truncateChars(hazardTitle, available - this.charLength(ellipsis));
    return `${prefix}${truncated}${ellipsis}`;
  }

  private charLength(value: string): number {
    return Array.from(value).length;
  }

  private truncateChars(value: string, max: number): string {
    const chars = Array.from(value);
    if (chars.length <= max) return value;
    return chars.slice(0, max).join('');
  }

  private truncate(value: string, max: number): string {
    if (value.length <= max) return value;
    return value.slice(0, max);
  }

  private isDuplicateKeyError(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;
    const code = (error as { code?: string; errno?: number }).code;
    const errno = (error as { errno?: number }).errno;
    return code === 'ER_DUP_ENTRY' || errno === 1062;
  }

  async dashboardStats() {
    const hazards = await this.hazardRepository.find();
    const today = dayjs().format('YYYY-MM-DD');

    const statusCounts = Object.values(HazardStatus).map((status) => ({
      status,
      count: hazards.filter((h) => h.status === status).length,
    }));

    const overdueCount = hazards.filter(
      (h) => h.status !== HazardStatus.Closed && h.deadline && h.deadline < today,
    ).length;

    const levelCounts = Object.values(SeverityLevel).map((level) => ({
      level,
      count: hazards.filter((h) => h.level === level).length,
    }));

    const escalatedCount = hazards.filter((h) => h.escalatedIncidentId !== null).length;

    return {
      total: hazards.length,
      statusCounts,
      overdueCount,
      escalatedCount,
      levelCounts,
      pendingReviewCount: hazards.filter((h) => h.status === HazardStatus.PendingReview).length,
    };
  }

  async verifyChainConsistency(): Promise<{
    ok: boolean;
    checkedAt: string;
    issues: Array<{ level: 'error' | 'warning'; scope: string; message: string; hazardId?: number; incidentId?: number }>;
    summary: {
      hazards: number;
      escalatedHazards: number;
      linkedIncidents: number;
      failedInspectionItems: number;
    };
  }> {
    const issues: Array<{ level: 'error' | 'warning'; scope: string; message: string; hazardId?: number; incidentId?: number }> = [];
    const now = new Date().toISOString();

    const [hazards, incidents, inspections] = await Promise.all([
      this.hazardRepository.find(),
      this.incidentRepository.find(),
      this.dataSource.manager.find(SafetyInspection, { relations: ['items'] }),
    ]);

    const incidentMap = new Map(incidents.map((i) => [i.id, i]));
    const hazardMap = new Map(hazards.map((h) => [h.id, h]));

    let failedInspectionItems = 0;
    for (const inspection of inspections) {
      for (const item of inspection.items ?? []) {
        if (item.passed) continue;
        failedInspectionItems += 1;
        const matched = hazards.find(
          (h) => h.sourceInspectionId === inspection.id && h.sourceItemName === item.name,
        );
        if (!matched) {
          issues.push({
            level: 'warning',
            scope: 'inspection_to_hazard',
            message: `检查 #${inspection.id} 的未通过项「${item.name}」未找到对应隐患`,
          });
        }
      }
    }

    let escalatedHazards = 0;
    let linkedIncidents = 0;

    for (const hazard of hazards) {
      if (hazard.escalatedIncidentId === null) {
        if (hazard.escalatedAt !== null) {
          issues.push({
            level: 'error',
            scope: 'residual_marker',
            message: `隐患 #${hazard.id} 的 escalatedAt 有值但 escalatedIncidentId 为空（残留升级标记）`,
            hazardId: hazard.id,
          });
        }
        continue;
      }

      escalatedHazards += 1;
      const incidentId = hazard.escalatedIncidentId;
      const incident = incidentMap.get(incidentId);

      if (!incident) {
        issues.push({
          level: 'error',
          scope: 'broken_link',
          message: `隐患 #${hazard.id} 指向事件 #${incidentId}，但该事件不存在（残留升级标记）`,
          hazardId: hazard.id,
          incidentId,
        });
        continue;
      }

      linkedIncidents += 1;

      if (incident.sourceHazardId !== hazard.id) {
        issues.push({
          level: 'error',
          scope: 'bidirectional_mismatch',
          message: `隐患 #${hazard.id} → 事件 #${incidentId} 关联不一致：事件.sourceHazardId=${incident.sourceHazardId}`,
          hazardId: hazard.id,
          incidentId,
        });
      }

      if (incident.severity !== hazard.level) {
        issues.push({
          level: 'error',
          scope: 'field_mismatch',
          message: `隐患 #${hazard.id} 等级 ${hazard.level} 与事件 #${incidentId} 等级 ${incident.severity} 不一致`,
          hazardId: hazard.id,
          incidentId,
        });
      }

      if (incident.area !== hazard.area) {
        issues.push({
          level: 'error',
          scope: 'field_mismatch',
          message: `隐患 #${hazard.id} 区域「${hazard.area}」与事件 #${incidentId} 区域「${incident.area}」不一致`,
          hazardId: hazard.id,
          incidentId,
        });
      }

      if (incident.status !== IncidentStatus.Reported) {
        issues.push({
          level: 'warning',
          scope: 'status_drift',
          message: `升级事件 #${incidentId} 状态已变更为 ${incident.status}（预期为已上报）`,
          hazardId: hazard.id,
          incidentId,
        });
      }

      const hazardTimelineHasIncident = (hazard.timeline ?? []).some(
        (t) => t.label.includes(`事件 #${incidentId}`),
      );
      if (!hazardTimelineHasIncident) {
        issues.push({
          level: 'warning',
          scope: 'timeline_gap',
          message: `隐患 #${hazard.id} 时间线未记录升级至事件 #${incidentId}`,
          hazardId: hazard.id,
        });
      }

      const incidentTimelineHasHazard = (incident.timeline ?? []).some(
        (t) => t.label.includes(`隐患 #${hazard.id}`),
      );
      if (!incidentTimelineHasHazard) {
        issues.push({
          level: 'warning',
          scope: 'timeline_gap',
          message: `事件 #${incidentId} 时间线未记录来源隐患 #${hazard.id}`,
          incidentId,
        });
      }
    }

    for (const incident of incidents) {
      if (incident.sourceHazardId === null) continue;
      const hazard = hazardMap.get(incident.sourceHazardId);
      if (!hazard) {
        issues.push({
          level: 'error',
          scope: 'broken_link',
          message: `事件 #${incident.id} 指向隐患 #${incident.sourceHazardId}，但该隐患不存在（孤儿事件）`,
          incidentId: incident.id,
        });
        continue;
      }
      if (hazard.escalatedIncidentId !== incident.id) {
        issues.push({
          level: 'error',
          scope: 'bidirectional_mismatch',
          message: `事件 #${incident.id} → 隐患 #${hazard.id} 反向关联不一致：隐患.escalatedIncidentId=${hazard.escalatedIncidentId}`,
          hazardId: hazard.id,
          incidentId: incident.id,
        });
      }
    }

    return {
      ok: issues.filter((i) => i.level === 'error').length === 0,
      checkedAt: now,
      issues,
      summary: {
        hazards: hazards.length,
        escalatedHazards,
        linkedIncidents,
        failedInspectionItems,
      },
    };
  }

  private decorate(hazard: SafetyHazard): HazardView {
    const today = dayjs().format('YYYY-MM-DD');
    const isOverdue =
      hazard.status !== HazardStatus.Closed && !!hazard.deadline && hazard.deadline < today;
    return { ...hazard, isOverdue };
  }
}
