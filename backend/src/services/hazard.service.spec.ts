import { HazardService } from './hazard.service';
import { SafetyHazard } from '../models/hazard.entity';
import { SafetyIncident } from '../models/incident.entity';
import { SafetyInspection } from '../models/inspection.entity';
import { HazardStatus, IncidentStatus, SeverityLevel } from '../types/enums';
import dayjs = require('dayjs');

function makeHazard(overrides: Partial<SafetyHazard> = {}): SafetyHazard {
  return Object.assign(new SafetyHazard(), {
    id: 1,
    title: '测试隐患',
    description: null,
    sourceInspectionId: 1,
    sourceItemName: '测试检查项',
    area: 'A区',
    level: SeverityLevel.Minor,
    inspectorId: 3,
    assigneeId: 4,
    deadline: dayjs().subtract(5, 'day').format('YYYY-MM-DD'),
    status: HazardStatus.Rectifying,
    rectificationNote: null,
    rectificationPhotoUrls: null,
    reviewNote: null,
    reopenCount: 0,
    escalatedAt: null,
    escalatedIncidentId: null,
    timeline: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  });
}

function makeIncident(overrides: Partial<SafetyIncident> = {}): SafetyIncident {
  return Object.assign(new SafetyIncident(), {
    id: 100,
    title: '[隐患升级] 测试隐患',
    description: '超期未整改自动升级。',
    occurredAt: new Date(),
    site: '城东综合体项目',
    area: 'A区',
    severity: SeverityLevel.Minor,
    category: 'Other' as any,
    involvedWorkerIds: [4],
    photoUrls: [],
    status: IncidentStatus.Reported,
    correctiveAction: null,
    correctiveDeadline: null,
    reporterId: 1,
    sourceHazardId: null,
    timeline: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  });
}

interface MockQueryRunner {
  manager: {
    findOne: jest.Mock;
    find: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  connect: jest.Mock;
  startTransaction: jest.Mock;
  commitTransaction: jest.Mock;
  rollbackTransaction: jest.Mock;
  release: jest.Mock;
}

function createMockQueryRunner(): MockQueryRunner {
  return {
    manager: {
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn().mockImplementation((_entity, data) => data),
      save: jest.fn(),
    },
    connect: jest.fn().mockResolvedValue(undefined),
    startTransaction: jest.fn().mockResolvedValue(undefined),
    commitTransaction: jest.fn().mockResolvedValue(undefined),
    rollbackTransaction: jest.fn().mockResolvedValue(undefined),
    release: jest.fn().mockResolvedValue(undefined),
  };
}

function createMockBuilder(candidates: SafetyHazard[]) {
  return {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(candidates),
  };
}

function createService(candidates: SafetyHazard[], opts?: {
  queryRunner?: MockQueryRunner;
  incidents?: SafetyIncident[];
  allHazards?: SafetyHazard[];
  allInspections?: any[];
  saveImpl?: (entity: any, qr: MockQueryRunner) => any;
}) {
  const qr = opts?.queryRunner ?? createMockQueryRunner();
  const hazards = opts?.allHazards ?? candidates;
  const incidents = opts?.incidents ?? [];
  const inspections = opts?.allInspections ?? [];

  const hazardRepository: any = {
    createQueryBuilder: jest.fn().mockReturnValue(createMockBuilder(candidates)),
    find: jest.fn().mockResolvedValue(hazards),
    findOne: jest.fn(),
    create: jest.fn().mockImplementation((_entity, data) => data),
    save: jest.fn(),
  };

  const incidentRepository: any = {
    find: jest.fn().mockResolvedValue(incidents),
    findOne: jest.fn(),
    create: jest.fn().mockImplementation((_entity, data) => data),
    save: jest.fn(),
  };

  const dataSource: any = {
    createQueryRunner: jest.fn().mockReturnValue(qr),
    manager: {
      find: jest.fn().mockImplementation((entity) => {
        if (entity === SafetyInspection) return Promise.resolve(inspections);
        return Promise.resolve([]);
      }),
    },
  };

  if (opts?.saveImpl) {
    qr.manager.save.mockImplementation((entity) => opts.saveImpl!(entity, qr));
  }

  return {
    service: new HazardService(hazardRepository, incidentRepository, dataSource),
    hazardRepository,
    incidentRepository,
    dataSource,
    qr,
  };
}

describe('HazardService', () => {
  describe('escalateOverdue - 标题截断', () => {
    it('超长隐患标题应截断至 160 字符以内，不报错', async () => {
      const longTitle = 'A'.repeat(200);
      const hazard = makeHazard({ id: 1, title: longTitle, area: 'B区'.repeat(100) });
      const { service, qr } = createService([hazard]);

      qr.manager.findOne.mockResolvedValue(hazard);
      qr.manager.save.mockImplementation(async (entity: any) => {
        if (entity instanceof SafetyIncident || entity.title?.startsWith('[隐患升级]')) {
          expect(entity.title.length).toBeLessThanOrEqual(160);
          return { ...entity, id: 200 };
        }
        return entity;
      });

      const result = await service.escalateOverdue(1);
      expect(result.escalated).toBe(1);
      expect(result.failed).toBe(0);
      expect(qr.commitTransaction).toHaveBeenCalled();
    });

    it('短标题不截断，完整保留前缀和原标题', async () => {
      const hazard = makeHazard({ id: 2, title: '临边防护缺失' });
      const { service, qr } = createService([hazard]);

      qr.manager.findOne.mockResolvedValue(hazard);
      let capturedTitle = '';
      qr.manager.save.mockImplementation(async (entity: any) => {
        if (entity.title?.startsWith('[隐患升级]')) {
          capturedTitle = entity.title;
          return { ...entity, id: 201 };
        }
        return entity;
      });

      await service.escalateOverdue(1);
      expect(capturedTitle).toBe('[隐患升级] 临边防护缺失');
      expect(capturedTitle.length).toBeLessThanOrEqual(160);
    });

    it('含 emoji 的标题按字符截断，不破坏字符', async () => {
      const emojiTitle = '🚨'.repeat(100);
      const hazard = makeHazard({ id: 3, title: emojiTitle });
      const { service, qr } = createService([hazard]);

      qr.manager.findOne.mockResolvedValue(hazard);
      qr.manager.save.mockImplementation(async (entity: any) => {
        if (entity.title?.startsWith('[隐患升级]')) {
          const chars = Array.from(entity.title);
          expect(chars.length).toBeLessThanOrEqual(160);
          expect(chars[chars.length - 1]).not.toBe('\u200D');
          return { ...entity, id: 202 };
        }
        return entity;
      });

      const result = await service.escalateOverdue(1);
      expect(result.escalated).toBe(1);
    });
  });

  describe('escalateOverdue - 幂等与并发兜底', () => {
    it('已升级的隐患不重复生成事件（双重检查）', async () => {
      const hazard = makeHazard({
        id: 10,
        escalatedIncidentId: 999,
        escalatedAt: new Date(),
      });
      const { service, qr } = createService([hazard]);

      qr.manager.findOne.mockResolvedValue(hazard);

      const result = await service.escalateOverdue(1);
      expect(result.escalated).toBe(0);
      expect(result.skipped).toBe(1);
      expect(qr.manager.save).not.toHaveBeenCalledWith(
        expect.objectContaining({ title: expect.stringContaining('[隐患升级]') }),
      );
    });

    it('唯一索引冲突（ER_DUP_ENTRY）时跳过而不报错', async () => {
      const hazard = makeHazard({ id: 11 });
      const { service, qr } = createService([hazard]);

      qr.manager.findOne.mockResolvedValue(hazard);
      qr.manager.save.mockImplementation(async (entity: any) => {
        if (entity.title?.startsWith('[隐患升级]')) {
          const err: any = new Error('Duplicate entry');
          err.code = 'ER_DUP_ENTRY';
          err.errno = 1062;
          throw err;
        }
        return entity;
      });

      const result = await service.escalateOverdue(1);
      expect(result.escalated).toBe(0);
      expect(result.skipped).toBe(1);
      expect(result.failed).toBe(0);
      expect(qr.rollbackTransaction).toHaveBeenCalled();
    });

    it('悲观锁读取后发现已被其他进程升级，跳过', async () => {
      const staleHazard = makeHazard({ id: 12, escalatedIncidentId: null });
      const { service, qr } = createService([staleHazard]);

      const lockedHazard = makeHazard({ id: 12, escalatedIncidentId: 888, escalatedAt: new Date() });
      qr.manager.findOne.mockResolvedValue(lockedHazard);

      const result = await service.escalateOverdue(1);
      expect(result.escalated).toBe(0);
      expect(result.skipped).toBe(1);
    });
  });

  describe('escalateOverdue - 单条失败隔离', () => {
    it('一条隐患升级失败不影响其他隐患', async () => {
      const hazard1 = makeHazard({ id: 20, title: '隐患A' });
      const hazard2 = makeHazard({ id: 21, title: '隐患B' });
      const hazard3 = makeHazard({ id: 22, title: '隐患C' });
      const { service, qr } = createService([hazard1, hazard2, hazard3]);

      let callCount = 0;
      qr.manager.findOne.mockImplementation(async (_entity: any, opts: any) => {
        const id = opts.where.id;
        if (id === 20) return hazard1;
        if (id === 21) return hazard2;
        if (id === 22) return hazard3;
        return null;
      });

      qr.manager.save.mockImplementation(async (entity: any) => {
        if (entity.title?.startsWith('[隐患升级]') || entity.sourceHazardId !== undefined) {
          callCount += 1;
          if (entity.sourceHazardId === 21 || (entity.title && entity.title.includes('隐患B'))) {
            throw new Error('数据库连接中断');
          }
          return { ...entity, id: 300 + callCount };
        }
        return entity;
      });

      const result = await service.escalateOverdue(1);
      expect(result.escalated).toBe(2);
      expect(result.failed).toBe(1);
      expect(result.errors[0].hazardId).toBe(21);
    });

    it('无候选隐患时返回空结果', async () => {
      const { service } = createService([]);
      const result = await service.escalateOverdue(1);
      expect(result).toEqual({
        escalated: 0,
        skipped: 0,
        failed: 0,
        incidentIds: [],
        errors: [],
      });
    });
  });

  describe('escalateOverdue - 事件字段与时间线', () => {
    it('生成事件的等级、区域、状态与隐患一致', async () => {
      const hazard = makeHazard({
        id: 30,
        level: SeverityLevel.Major,
        area: '主体结构10层',
        status: HazardStatus.PendingReview,
      });
      const { service, qr } = createService([hazard]);

      qr.manager.findOne.mockResolvedValue(hazard);
      let capturedIncident: any = null;
      qr.manager.save.mockImplementation(async (entity: any) => {
        if (entity.title?.startsWith('[隐患升级]')) {
          capturedIncident = entity;
          return { ...entity, id: 400 };
        }
        return entity;
      });

      await service.escalateOverdue(2);
      expect(capturedIncident).not.toBeNull();
      expect(capturedIncident.severity).toBe(SeverityLevel.Major);
      expect(capturedIncident.area).toBe('主体结构10层');
      expect(capturedIncident.status).toBe(IncidentStatus.Reported);
      expect(capturedIncident.sourceHazardId).toBe(30);
      expect(capturedIncident.occurredAt).toBeInstanceOf(Date);
      expect(capturedIncident.timeline[0].label).toContain('隐患 #30');
    });

    it('隐患时间线记录事件编号', async () => {
      const hazard = makeHazard({ id: 31, timeline: [] });
      const { service, qr } = createService([hazard]);

      qr.manager.findOne.mockResolvedValue(hazard);
      qr.manager.save.mockImplementation(async (entity: any) => {
        if (entity.title?.startsWith('[隐患升级]')) {
          return { ...entity, id: 401 };
        }
        if (entity.id === 31 && entity.escalatedIncidentId === 401) {
          expect(entity.timeline.some((t: any) => t.label.includes('事件 #401'))).toBe(true);
        }
        return entity;
      });

      const result = await service.escalateOverdue(1);
      expect(result.incidentIds).toContain(401);
    });
  });

  describe('verifyChainConsistency - 长链路校验', () => {
    it('一致的链路返回 ok=true', async () => {
      const hazard = makeHazard({
        id: 50,
        escalatedIncidentId: 500,
        escalatedAt: new Date(),
        level: SeverityLevel.Moderate,
        area: 'A区',
        timeline: [{ at: new Date().toISOString(), label: '超期未关闭已升级为安全事件 #500' }],
      });
      const incident = makeIncident({
        id: 500,
        sourceHazardId: 50,
        severity: SeverityLevel.Moderate,
        area: 'A区',
        status: IncidentStatus.Reported,
        timeline: [{ at: new Date().toISOString(), label: '隐患 #50 超期升级，自动生成事件' }],
      });
      const { service } = createService([hazard], {
        allHazards: [hazard],
        incidents: [incident],
        allInspections: [],
      });

      const report = await service.verifyChainConsistency();
      expect(report.ok).toBe(true);
      expect(report.summary.escalatedHazards).toBe(1);
      expect(report.summary.linkedIncidents).toBe(1);
      expect(report.issues.filter((i) => i.level === 'error')).toHaveLength(0);
    });

    it('检测残留升级标记（escalatedAt有值但escalatedIncidentId为空）', async () => {
      const hazard = makeHazard({
        id: 51,
        escalatedIncidentId: null,
        escalatedAt: new Date(),
      });
      const { service } = createService([hazard], { allHazards: [hazard], incidents: [] });

      const report = await service.verifyChainConsistency();
      expect(report.ok).toBe(false);
      expect(report.issues.some((i) => i.scope === 'residual_marker')).toBe(true);
    });

    it('检测断裂链接（隐患指向不存在的事件）', async () => {
      const hazard = makeHazard({
        id: 52,
        escalatedIncidentId: 999,
        escalatedAt: new Date(),
      });
      const { service } = createService([hazard], { allHazards: [hazard], incidents: [] });

      const report = await service.verifyChainConsistency();
      expect(report.ok).toBe(false);
      expect(report.issues.some((i) => i.scope === 'broken_link')).toBe(true);
    });

    it('检测双向关联不一致', async () => {
      const hazard = makeHazard({
        id: 53,
        escalatedIncidentId: 600,
        escalatedAt: new Date(),
      });
      const incident = makeIncident({
        id: 600,
        sourceHazardId: 999,
      });
      const { service } = createService([hazard], {
        allHazards: [hazard],
        incidents: [incident],
      });

      const report = await service.verifyChainConsistency();
      expect(report.ok).toBe(false);
      expect(report.issues.some((i) => i.scope === 'bidirectional_mismatch')).toBe(true);
    });

    it('检测等级不一致', async () => {
      const hazard = makeHazard({
        id: 54,
        escalatedIncidentId: 601,
        escalatedAt: new Date(),
        level: SeverityLevel.Major,
        area: 'A区',
        timeline: [{ at: new Date().toISOString(), label: '升级为安全事件 #601' }],
      });
      const incident = makeIncident({
        id: 601,
        sourceHazardId: 54,
        severity: SeverityLevel.Minor,
        area: 'A区',
        timeline: [{ at: new Date().toISOString(), label: '隐患 #54 升级' }],
      });
      const { service } = createService([hazard], {
        allHazards: [hazard],
        incidents: [incident],
      });

      const report = await service.verifyChainConsistency();
      expect(report.issues.some((i) => i.scope === 'field_mismatch' && i.message.includes('等级'))).toBe(true);
    });

    it('检测孤儿事件（事件指向不存在的隐患）', async () => {
      const incident = makeIncident({ id: 700, sourceHazardId: 888 });
      const { service } = createService([], {
        allHazards: [],
        incidents: [incident],
      });

      const report = await service.verifyChainConsistency();
      expect(report.ok).toBe(false);
      expect(report.issues.some((i) => i.scope === 'broken_link' && i.message.includes('孤儿事件'))).toBe(true);
    });

    it('检测检查未通过项缺少对应隐患', async () => {
      const inspection = {
        id: 1,
        items: [
          { id: 1, name: '缺失的防护', passed: false, remark: '', photoUrls: [] },
        ],
      };
      const { service } = createService([], {
        allHazards: [],
        incidents: [],
        allInspections: [inspection],
      });

      const report = await service.verifyChainConsistency();
      expect(report.summary.failedInspectionItems).toBe(1);
      expect(report.issues.some((i) => i.scope === 'inspection_to_hazard')).toBe(true);
    });
  });
});
