import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { InspectionItem } from '../models/inspectionItem.entity';
import { SafetyInspection } from '../models/inspection.entity';
import { HazardLevel, InspectionStatus } from '../types/enums';
import { HazardService } from './hazard.service';

@Injectable()
export class InspectionService {
  constructor(
    @InjectRepository(SafetyInspection)
    private readonly inspectionRepository: Repository<SafetyInspection>,
    private readonly hazardService: HazardService,
  ) {}

  async list() {
    return this.inspectionRepository.find({ order: { inspectionDate: 'DESC' } });
  }

  async getById(id: number) {
    const inspection = await this.inspectionRepository.findOne({ where: { id } });
    if (!inspection) throw new NotFoundException('安全检查不存在');
    return inspection;
  }

  async createPlan(payload: Partial<SafetyInspection>) {
    const items = (payload.items ?? []).map((item) =>
      Object.assign(new InspectionItem(), {
        name: item.name,
        passed: item.passed ?? false,
        remark: item.remark ?? null,
        photoUrls: item.photoUrls ?? [],
        level: item.level ?? HazardLevel.Medium,
      }),
    );
    return this.inspectionRepository.save(
      this.inspectionRepository.create({
        ...payload,
        status: payload.status ?? InspectionStatus.Scheduled,
        totalScore: payload.totalScore ?? 0,
        hazardCount: payload.hazardCount ?? 0,
        passedCount: payload.passedCount ?? 0,
        items,
      }),
    );
  }

  async execute(
    id: number,
    items: InspectionItem[],
    inspectorId: number,
  ) {
    const inspection = await this.getById(id);
    const existingIds = new Set(
      (inspection.items ?? []).map((item) => item.id).filter((x): x is number => !!x),
    );
    inspection.items = items.map((item) => {
      const entity = new InspectionItem();
      if (item.id && existingIds.has(item.id)) {
        entity.id = item.id;
      }
      entity.name = item.name;
      entity.passed = item.passed ?? false;
      entity.remark = item.remark ?? null;
      entity.level = item.level ?? HazardLevel.Medium;
      entity.photoUrls = item.photoUrls ?? [];
      return entity;
    });
    inspection.passedCount = inspection.items.filter((item) => item.passed).length;
    inspection.hazardCount = inspection.items.length - inspection.passedCount;
    inspection.totalScore = inspection.items.length
      ? Math.round((inspection.passedCount / inspection.items.length) * 100)
      : 0;
    inspection.status = inspection.hazardCount > 0 ? InspectionStatus.Failed : InspectionStatus.Completed;
    const saved = await this.inspectionRepository.save(inspection);

    const hazards = await this.hazardService.syncFromInspection(
      saved,
      saved.items,
      inspectorId,
    );

    return { inspection: saved, generatedHazards: hazards.length };
  }

  async report(id: number) {
    const inspection = await this.getById(id);
    return {
      inspection,
      result: inspection.status,
      summary: `${inspection.area} 共检查 ${inspection.items.length} 项，合格 ${inspection.passedCount} 项，发现隐患 ${inspection.hazardCount} 项。`,
    };
  }
}
