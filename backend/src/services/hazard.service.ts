import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import dayjs = require('dayjs');
import { DataSource, FindOptionsWhere, IsNull, LessThan, LessThanOrEqual, Not, Repository } from 'typeorm';
import { SafetyHazard } from '../models/hazard.entity';
import { SafetyIncident } from '../models/incident.entity';
import { SafetyInspection } from '../models/inspection.entity';
import { HazardStatus, IncidentCategory, IncidentStatus, SeverityLevel } from '../types/enums';
import { logger } from '../utils/logger';

const DEFAULT_DEADLINE_DAYS = 7;
const ESCALATION_OVERDUE_DAYS = 3;

@Injectable()
export class HazardService {
  constructor(
    @InjectRepository(SafetyHazard)
    private readonly hazardRepository: Repository<SafetyHazard>,
    @InjectRepository(SafetyInspection)
    private readonly inspectionRepository: Repository<SafetyInspection>,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async list(query: { status?: HazardStatus; level?: SeverityLevel; page?: number; pageSize?: number }) {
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

    return { items: items.map((item) => this.withOverdue(item)), total, page, pageSize };
  }

  async getById(id: number) {
    const hazard = await this.hazardRepository.findOne({ where: { id } });
    if (!hazard) throw new NotFoundException('隐患不存在');
    return this.withOverdue(hazard);
  }

  /** 检查未通过项自动生成隐患：同一检查项不重复生成，已关闭项复查不合格重新打开 */
  async generateFromInspection(inspection: SafetyInspection, actorId?: number) {
    const result = { created: 0, reopened: 0, skipped: 0 };
    const failedItems = (inspection.items ?? []).filter((item) => !item.passed);

    for (const item of failedItems) {
      const existing = await this.hazardRepository.findOne({
        where: { inspectionId: inspection.id, itemName: item.name },
      });

      if (!existing) {
        await this.hazardRepository.save(
          this.hazardRepository.create({
            inspectionId: inspection.id,
            inspectionName: inspection.name,
            itemName: item.name,
            level: SeverityLevel.Moderate,
            inspectorId: inspection.inspectorId,
            assigneeId: null,
            deadlineDays: DEFAULT_DEADLINE_DAYS,
            deadline: dayjs().add(DEFAULT_DEADLINE_DAYS, 'day').format('YYYY-MM-DD'),
            status: HazardStatus.PendingAssign,
            rectifyNote: null,
            reviewNote: null,
            timeline: [
              {
                at: new Date().toISOString(),
                label: '检查未通过，隐患自动生成',
                actorId: actorId ?? inspection.inspectorId,
                note: item.remark ?? undefined,
              },
            ],
          }),
        );
        result.created += 1;
      } else if (existing.status === HazardStatus.Closed) {
        existing.status = HazardStatus.PendingAssign;
        existing.assigneeId = null;
        existing.rectifyNote = null;
        existing.reviewNote = null;
        existing.deadline = dayjs().add(existing.deadlineDays, 'day').format('YYYY-MM-DD');
        existing.timeline = [
          ...(existing.timeline ?? []),
          {
            at: new Date().toISOString(),
            label: '复查不合格，隐患重新打开',
            actorId: actorId ?? inspection.inspectorId,
            note: item.remark ?? undefined,
          },
        ];
        await this.hazardRepository.save(existing);
        result.reopened += 1;
      } else {
        result.skipped += 1;
      }
    }

    return result;
  }

  async assign(id: number, payload: { assigneeId: number; level?: SeverityLevel; deadlineDays?: number }, actorId: number) {
    const hazard = await this.findRaw(id);
    if (hazard.status !== HazardStatus.PendingAssign) {
      throw new BadRequestException('仅待指派状态的隐患可指派整改人');
    }
    hazard.assigneeId = payload.assigneeId;
    if (payload.level) hazard.level = payload.level;
    if (payload.deadlineDays && payload.deadlineDays > 0) {
      hazard.deadlineDays = payload.deadlineDays;
      hazard.deadline = dayjs().add(payload.deadlineDays, 'day').format('YYYY-MM-DD');
    }
    hazard.status = HazardStatus.Rectifying;
    hazard.timeline = [
      ...(hazard.timeline ?? []),
      { at: new Date().toISOString(), label: `已指派整改人 #${payload.assigneeId}`, actorId },
    ];
    return this.withOverdue(await this.hazardRepository.save(hazard));
  }

  async submitRectification(id: number, note: string, actorId: number) {
    const hazard = await this.findRaw(id);
    if (hazard.status !== HazardStatus.Rectifying) {
      throw new BadRequestException('仅整改中的隐患可提交整改说明');
    }
    hazard.rectifyNote = note;
    hazard.status = HazardStatus.PendingReview;
    hazard.timeline = [
      ...(hazard.timeline ?? []),
      { at: new Date().toISOString(), label: '已提交整改说明', actorId, note },
    ];
    return this.withOverdue(await this.hazardRepository.save(hazard));
  }

  async review(id: number, approved: boolean, reason: string | undefined, actorId: number) {
    const hazard = await this.findRaw(id);
    if (hazard.status !== HazardStatus.PendingReview) {
      throw new BadRequestException('仅待复核状态的隐患可复核');
    }
    if (approved) {
      hazard.status = HazardStatus.Closed;
      hazard.reviewNote = reason ?? null;
      hazard.timeline = [
        ...(hazard.timeline ?? []),
        { at: new Date().toISOString(), label: '复核通过，隐患关闭', actorId, note: reason },
      ];
    } else {
      if (!reason) throw new BadRequestException('复核退回必须填写退回原因');
      hazard.status = HazardStatus.Rectifying;
      hazard.reviewNote = reason;
      hazard.timeline = [
        ...(hazard.timeline ?? []),
        { at: new Date().toISOString(), label: '复核退回', actorId, note: reason },
      ];
    }
    return this.withOverdue(await this.hazardRepository.save(hazard));
  }

  /** 超期 3 个自然日及以上且未关闭的隐患升级为安全事件；同一隐患只升级一次，单条原子提交互不影响 */
  async escalateOverdue(actorId?: number) {
    const threshold = dayjs().subtract(ESCALATION_OVERDUE_DAYS, 'day').format('YYYY-MM-DD');
    const candidates = await this.hazardRepository.find({
      where: {
        status: Not(HazardStatus.Closed),
        escalatedIncidentId: IsNull(),
        deadline: LessThanOrEqual(threshold),
      },
    });

    const escalated: SafetyHazard[] = [];
    const failed: Array<{ id: number; reason: string }> = [];

    for (const candidate of candidates) {
      try {
        const hazard = await this.dataSource.transaction(async (manager) => {
          // 原子认领：并发/重复触发时仅一个事务能将占位标记写入，其余 affected=0 直接跳过；
          // 占位标记取隐患 id 的负数，既不冲突真实事件编号，也随事务回滚自动消失
          const claim = await manager.update(
            SafetyHazard,
            { id: candidate.id, escalatedIncidentId: IsNull(), status: Not(HazardStatus.Closed) },
            { escalatedIncidentId: -candidate.id },
          );
          if (!claim.affected) return null;

          const hazard = await manager.findOne(SafetyHazard, { where: { id: candidate.id } });
          if (!hazard) throw new NotFoundException('隐患不存在');
          const inspection = await manager.findOne(SafetyInspection, {
            where: { id: hazard.inspectionId },
          });
          const overdueDays = Math.max(dayjs().diff(dayjs(hazard.deadline), 'day'), ESCALATION_OVERDUE_DAYS);
          const now = new Date().toISOString();
          const incident = await manager.save(
            manager.create(SafetyIncident, {
              // 按码点截断，标题接近字段上限时不致创建失败
              title: Array.from(`隐患升级：${hazard.itemName}`).slice(0, 150).join(''),
              description: `来源检查「${hazard.inspectionName}」未通过项「${hazard.itemName}」超期 ${overdueDays} 个自然日未关闭，自动升级为安全事件。`,
              occurredAt: new Date(),
              site: '未登记',
              area: inspection?.area ?? '未登记',
              severity: hazard.level,
              category: IncidentCategory.Other,
              involvedWorkerIds: hazard.assigneeId ? [hazard.assigneeId] : [],
              photoUrls: [],
              status: IncidentStatus.Reported,
              correctiveAction: null,
              correctiveDeadline: hazard.deadline,
              reporterId: actorId ?? hazard.inspectorId,
              timeline: [
                {
                  at: now,
                  label: `隐患 #${hazard.id}（${hazard.itemName}）超期升级，自动生成事件`,
                  actorId: actorId ?? hazard.inspectorId,
                },
              ],
            }),
          );
          hazard.escalatedIncidentId = incident.id;
          hazard.timeline = [
            ...(hazard.timeline ?? []),
            {
              at: now,
              label: `超期 ${overdueDays} 天未关闭，已升级生成安全事件 #${incident.id}`,
              actorId,
            },
          ];
          await manager.save(hazard);
          return hazard;
        });
        if (hazard) escalated.push(hazard);
      } catch (error) {
        logger.warn(`隐患 #${candidate.id} 升级失败，已回滚保持原状态`, error);
        failed.push({ id: candidate.id, reason: error instanceof Error ? error.message : String(error) });
      }
    }

    return { escalated: escalated.length, items: escalated.map((item) => this.withOverdue(item)), failed };
  }

  async dashboardStats() {
    const today = dayjs().format('YYYY-MM-DD');
    const [total, pendingReview, overdue, escalated] = await Promise.all([
      this.hazardRepository.count(),
      this.hazardRepository.count({ where: { status: HazardStatus.PendingReview } }),
      this.hazardRepository.count({
        where: { status: Not(HazardStatus.Closed), deadline: LessThan(today) },
      }),
      this.hazardRepository.count({ where: { escalatedIncidentId: Not(IsNull()) } }),
    ]);
    return { total, pendingReview, overdue, escalated };
  }

  private async findRaw(id: number) {
    const hazard = await this.hazardRepository.findOne({ where: { id } });
    if (!hazard) throw new NotFoundException('隐患不存在');
    return hazard;
  }

  private withOverdue(hazard: SafetyHazard) {
    const overdue =
      hazard.status !== HazardStatus.Closed &&
      dayjs(hazard.deadline).isValid() &&
      dayjs().format('YYYY-MM-DD') > dayjs(hazard.deadline).format('YYYY-MM-DD');
    return Object.assign(hazard, { overdue });
  }
}
