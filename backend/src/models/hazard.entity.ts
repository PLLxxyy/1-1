import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { HazardStatus, SeverityLevel } from '../types/enums';

@Entity('safety_hazard')
export class SafetyHazard {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'varchar', length: 200 })
  title!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ type: 'int' })
  sourceInspectionId!: number;

  @Column({ type: 'varchar', length: 200 })
  sourceItemName!: string;

  @Column({ type: 'varchar', length: 160 })
  area!: string;

  @Column({ type: 'enum', enum: SeverityLevel, default: SeverityLevel.Minor })
  level!: SeverityLevel;

  @Column({ type: 'int' })
  inspectorId!: number;

  @Column({ type: 'int', nullable: true })
  assigneeId!: number | null;

  @Column({ type: 'date', nullable: true })
  deadline!: string | null;

  @Column({ type: 'enum', enum: HazardStatus, default: HazardStatus.PendingAssign })
  status!: HazardStatus;

  @Column({ type: 'text', nullable: true })
  rectificationNote!: string | null;

  @Column({ type: 'json', nullable: true })
  rectificationPhotoUrls!: string[] | null;

  @Column({ type: 'text', nullable: true })
  reviewNote!: string | null;

  @Column({ type: 'int', default: 0 })
  reopenCount!: number;

  @Column({ type: 'datetime', nullable: true })
  escalatedAt!: Date | null;

  @Column({ type: 'int', nullable: true })
  escalatedIncidentId!: number | null;

  @Column({ type: 'json', nullable: true })
  timeline!: Array<{ at: string; label: string; actorId?: number; note?: string }> | null;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
