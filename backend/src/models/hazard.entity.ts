import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { HazardLevel, HazardStatus } from '../types/enums';
import { InspectionItem } from './inspectionItem.entity';
import { SafetyInspection } from './inspection.entity';

export interface HazardTimelineEntry {
  at: string;
  label: string;
  actorId?: number;
  note?: string;
}

@Entity('safety_hazard')
@Index('IDX_hazard_source_item', ['sourceInspectionId', 'sourceItemId'], { unique: true })
export class SafetyHazard {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'varchar', length: 200 })
  title!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ type: 'enum', enum: HazardLevel, default: HazardLevel.Medium })
  level!: HazardLevel;

  @Column({ type: 'enum', enum: HazardStatus, default: HazardStatus.PendingAssignment })
  status!: HazardStatus;

  @Column({ type: 'int' })
  sourceInspectionId!: number;

  @ManyToOne(() => SafetyInspection, { onDelete: 'CASCADE', nullable: true })
  sourceInspection?: SafetyInspection;

  @Column({ type: 'int', nullable: true })
  sourceItemId!: number | null;

  @ManyToOne(() => InspectionItem, { onDelete: 'SET NULL', nullable: true })
  sourceItem?: InspectionItem;

  @Column({ type: 'int', nullable: true })
  inspectorId!: number | null;

  @Column({ type: 'int', nullable: true })
  assigneeId!: number | null;

  @Column({ type: 'int', nullable: true })
  reviewerId!: number | null;

  @Column({ type: 'date', nullable: true })
  deadline!: string | null;

  @Column({ type: 'text', nullable: true })
  rectificationNote!: string | null;

  @Column({ type: 'json', nullable: true })
  rectificationPhotoUrls!: string[] | null;

  @Column({ type: 'datetime', nullable: true })
  submittedAt!: Date | null;

  @Column({ type: 'datetime', nullable: true })
  closedAt!: Date | null;

  @Column({ type: 'text', nullable: true })
  returnReason!: string | null;

  @Column({ type: 'int', nullable: true })
  @Index('IDX_hazard_escalation_incident', { unique: true })
  escalationIncidentId!: number | null;

  @Column({ type: 'datetime', nullable: true })
  escalatedAt!: Date | null;

  @Column({ type: 'json' })
  timeline!: HazardTimelineEntry[];

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
