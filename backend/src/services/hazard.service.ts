import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import dayjs = require('dayjs');
import { DataSource, FindOptionsWhere, Repository } from 'typeorm';
import { SafetyHazard } from '../models/hazard.entity';
import { SafetyIncident } from '../models/incident.entity';
import { SafetyInspection } from '../models/inspection.entity';
import { InspectionItem } from '../models/inspectionItem.entity';
import { HazardStatus, IncidentCategory, IncidentStatus, SeverityLevel } from '../types/enums';

type TimelineEntry = { at: string; label: string; actorId?: number; note?: string };

const ESCALATE_OVERDUE_DAYS = 3;
const MISSING_PLACEHOLDER = '未登记';
const ESCALATION_TITLE_PREFIX = '隐患超期升级：';
// 关联事件标题列上限（safety_incident.title varchar(160)），超长需截断避免创建失败
const INCIDENT_TITLE_MAX = 160;

@Injectable()
export class HazardService {
  constructor(
    @InjectRepository(SafetyHazard)
    private readonly hazardRepository: Repository<SafetyHazard>,
    @InjectRepository(SafetyInspection)
    private readonly inspectionRepository: Repository<SafetyInspection>,
    private readonly dataSource: DataSource,
  ) {}

  async list(query: { status?: HazardStatus; severity?: SeverityLevel }) {
    const where: FindOptionsWhere<SafetyHazard> = {};
    if (query.status) where.status = query.status;
    if (query.severity) where.severity = query.severity;
    const hazards = await this.hazardRepository.find({
      where,
      order: { createdAt: 'DESC' },
    });
    return hazards.map((hazard) => this.decorate(hazard));
  }

  async getById(id: number) {
    const hazard = await this.hazardRepository.findOne({ where: { id } });
    if (!hazard) throw new NotFoundException('隐患不存在');
    return this.decorate(hazard);
  }

  /**
   * 检查执行后同步隐患：未通过项生成隐患，同一检查项不重复生成，
   * 已关闭项复查不合格则重新打开。
   */
  async syncFromInspection(inspection: SafetyInspection, actorId: number) {
    const failedItems = (inspection.items ?? []).filter((item) => !item.passed);
    for (const item of failedItems) {
      await this.upsertFromItem(inspection, item, actorId);
    }
  }

  private async upsertFromItem(
    inspection: SafetyInspection,
    item: InspectionItem,
    actorId: number,
  ) {
    const existing = await this.hazardRepository.findOne({
      where: { inspectionId: inspection.id, inspectionItemName: item.name },
    });

    if (!existing) {
      const hazard = this.hazardRepository.create({
        title: `${inspection.area} - ${item.name}`,
        description: item.remark ?? null,
        inspectionId: inspection.id,
        inspectionName: inspection.name,
        inspectionItemId: item.id ?? 0,
        inspectionItemName: item.name,
        severity: SeverityLevel.Minor,
        status: HazardStatus.Pending,
        assigneeId: null,
        deadline: null,
        rectifyNote: null,
        createdById: actorId,
        closedAt: null,
        timeline: [
          {
            at: new Date().toISOString(),
            label: '隐患由检查未通过项自动生成',
            actorId,
            note: item.remark ?? undefined,
          },
        ],
      });
      await this.hazardRepository.save(hazard);
      return;
    }

    // 同一检查项已有未关闭隐患：不重复生成
    if (existing.status !== HazardStatus.Closed) return;

    // 已关闭项复查仍不合格：重新打开
    existing.status = HazardStatus.Pending;
    existing.assigneeId = null;
    existing.deadline = null;
    existing.rectifyNote = null;
    existing.closedAt = null;
    existing.inspectionItemId = item.id ?? existing.inspectionItemId;
    existing.timeline = this.appendTimeline(existing.timeline, {
      at: new Date().toISOString(),
      label: '复查不合格，隐患重新打开',
      actorId,
      note: item.remark ?? undefined,
    });
    await this.hazardRepository.save(existing);
  }

  async assign(
    id: number,
    payload: { assigneeId: number; deadline: string; severity?: SeverityLevel },
    actorId: number,
  ) {
    const hazard = await this.requireEntity(id);
    if (hazard.status !== HazardStatus.Pending && hazard.status !== HazardStatus.Rectifying) {
      throw new BadRequestException('仅待指派或整改中的隐患可指派');
    }
    if (!payload.assigneeId || !payload.deadline) {
      throw new BadRequestException('整改人与整改期限不能为空');
    }
    hazard.assigneeId = payload.assigneeId;
    hazard.deadline = payload.deadline;
    if (payload.severity) hazard.severity = payload.severity;
    hazard.status = HazardStatus.Rectifying;
    hazard.timeline = this.appendTimeline(hazard.timeline, {
      at: new Date().toISOString(),
      label: `已指派整改人 #${payload.assigneeId}，整改期限 ${payload.deadline}`,
      actorId,
    });
    await this.hazardRepository.save(hazard);
    return this.decorate(hazard);
  }

  async submitRectification(id: number, rectifyNote: string, actorId: number) {
    const hazard = await this.requireEntity(id);
    if (hazard.status !== HazardStatus.Rectifying) {
      throw new BadRequestException('仅整改中的隐患可提交整改说明');
    }
    if (!rectifyNote) throw new BadRequestException('整改说明不能为空');
    hazard.rectifyNote = rectifyNote;
    hazard.status = HazardStatus.Reviewing;
    hazard.timeline = this.appendTimeline(hazard.timeline, {
      at: new Date().toISOString(),
      label: '已提交整改说明，等待复核',
      actorId,
      note: rectifyNote,
    });
    await this.hazardRepository.save(hazard);
    return this.decorate(hazard);
  }

  async review(
    id: number,
    payload: { approved: boolean; note?: string },
    actorId: number,
  ) {
    const hazard = await this.requireEntity(id);
    if (hazard.status !== HazardStatus.Reviewing) {
      throw new BadRequestException('仅待复核的隐患可复核');
    }
    if (payload.approved) {
      hazard.status = HazardStatus.Closed;
      hazard.closedAt = new Date();
      hazard.timeline = this.appendTimeline(hazard.timeline, {
        at: new Date().toISOString(),
        label: '复核通过，隐患已关闭',
        actorId,
        note: payload.note,
      });
    } else {
      if (!payload.note) throw new BadRequestException('退回必须填写原因');
      hazard.status = HazardStatus.Rectifying;
      hazard.timeline = this.appendTimeline(hazard.timeline, {
        at: new Date().toISOString(),
        label: '复核退回，需重新整改',
        actorId,
        note: payload.note,
      });
    }
    await this.hazardRepository.save(hazard);
    return this.decorate(hazard);
  }

  private async requireEntity(id: number) {
    const hazard = await this.hazardRepository.findOne({ where: { id } });
    if (!hazard) throw new NotFoundException('隐患不存在');
    return hazard;
  }

  private appendTimeline(current: TimelineEntry[] | null, entry: TimelineEntry) {
    return [...(current ?? []), entry];
  }

  /** 计算超期自然日数：非已关闭且已过整改期限时为正整数，否则 0。 */
  private overdueDaysOf(hazard: Pick<SafetyHazard, 'status' | 'deadline'>) {
    if (hazard.status === HazardStatus.Closed || !hazard.deadline) return 0;
    const days = dayjs().startOf('day').diff(dayjs(hazard.deadline).startOf('day'), 'day');
    return days > 0 ? days : 0;
  }

  /** 超期未关闭标记 overdue，并附带超期自然日数与升级关联信息。 */
  private decorate(hazard: SafetyHazard) {
    const overdueDays = this.overdueDaysOf(hazard);
    return { ...hazard, overdue: overdueDays > 0, overdueDays };
  }

  /**
   * 超期隐患升级联动：未关闭且已超期 3 个自然日及以上、且尚未升级的隐患，
   * 各自原子地生成关联安全事件并回写升级关联。单条失败不影响其它隐患与自身原状态。
   */
  async escalateOverdue(actorId: number) {
    const candidates = await this.hazardRepository.find({
      where: { escalated: false },
    });
    const escalated: Array<{ hazardId: number; incidentId: number }> = [];

    for (const hazard of candidates) {
      if (this.overdueDaysOf(hazard) < ESCALATE_OVERDUE_DAYS) continue;
      const result = await this.escalateOne(hazard.id, actorId);
      if (result) escalated.push(result);
    }

    return { triggered: escalated.length, escalated };
  }

  /** 单条隐患升级：升级标记与事件创建在同一事务内完成，失败回滚且不影响隐患原状态。 */
  private async escalateOne(hazardId: number, actorId: number) {
    try {
      return await this.dataSource.transaction(async (manager) => {
        const hazardRepo = manager.getRepository(SafetyHazard);
        // 事务内加悲观写锁重新读取，确保"升级判定 + 事件创建 + 标记回写"整体唯一，
        // 并发触发时后者会阻塞至前者提交，随后读到 escalated=true 而放弃，不会生成第二个事件
        const hazard = await hazardRepo.findOne({
          where: { id: hazardId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!hazard || hazard.escalated) return null;
        if (this.overdueDaysOf(hazard) < ESCALATE_OVERDUE_DAYS) return null;

        const inspection = await this.inspectionRepository.findOne({
          where: { id: hazard.inspectionId },
        });
        const now = new Date();
        const overdueDays = this.overdueDaysOf(hazard);

        const incident = manager.getRepository(SafetyIncident).create({
          title: this.buildEscalationTitle(hazard.title),
          description:
            `隐患 #${hazard.id} 超期 ${overdueDays} 个自然日未关闭，自动升级为安全事件。` +
            (hazard.description ? `原始隐患描述：${hazard.description}` : ''),
          occurredAt: now,
          // 来源检查仅含区域信息，无工地字段，工地缺失填未登记
          site: MISSING_PLACEHOLDER,
          area: inspection?.area || MISSING_PLACEHOLDER,
          severity: hazard.severity,
          category: IncidentCategory.Other,
          involvedWorkerIds: hazard.assigneeId ? [hazard.assigneeId] : [],
          photoUrls: [],
          status: IncidentStatus.Reported,
          correctiveAction: null,
          correctiveDeadline: hazard.deadline,
          reporterId: actorId,
          timeline: [
            {
              at: now.toISOString(),
              label: `由隐患 #${hazard.id} 超期升级生成`,
              actorId,
              note: `来源检查：${hazard.inspectionName} / 检查项：${hazard.inspectionItemName}`,
            },
          ],
        });
        const savedIncident = await manager.getRepository(SafetyIncident).save(incident);

        hazard.escalated = true;
        hazard.escalatedIncidentId = savedIncident.id;
        hazard.escalatedAt = now;
        hazard.timeline = this.appendTimeline(hazard.timeline, {
          at: now.toISOString(),
          label: `超期 ${overdueDays} 个自然日，已升级为安全事件 #${savedIncident.id}`,
          actorId,
        });
        await hazardRepo.save(hazard);

        return { hazardId: hazard.id, incidentId: savedIncident.id };
      });
    } catch {
      // 事务回滚，隐患保持原状态，继续处理其它隐患
      return null;
    }
  }

  /** 生成升级事件标题，超过列上限时截断，保证不会因标题超长导致事件创建失败。 */
  private buildEscalationTitle(hazardTitle: string) {
    const full = `${ESCALATION_TITLE_PREFIX}${hazardTitle}`;
    if (full.length <= INCIDENT_TITLE_MAX) return full;
    const ellipsis = '…';
    const keep = INCIDENT_TITLE_MAX - ESCALATION_TITLE_PREFIX.length - ellipsis.length;
    return `${ESCALATION_TITLE_PREFIX}${hazardTitle.slice(0, keep)}${ellipsis}`;
  }

  async stats() {
    const hazards = await this.hazardRepository.find();
    const total = hazards.length;
    const pendingReview = hazards.filter((hazard) => hazard.status === HazardStatus.Reviewing).length;
    const overdue = hazards.filter((hazard) => this.overdueDaysOf(hazard) > 0).length;
    const escalated = hazards.filter((hazard) => hazard.escalated).length;
    return { total, pendingReview, overdue, escalated };
  }
}
