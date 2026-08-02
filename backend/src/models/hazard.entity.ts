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

  @Column({ type: 'int' })
  inspectionId!: number;

  @Column({ type: 'varchar', length: 160 })
  inspectionName!: string;

  @Column({ type: 'varchar', length: 160 })
  itemName!: string;

  @Column({ type: 'enum', enum: SeverityLevel, default: SeverityLevel.Moderate })
  level!: SeverityLevel;

  @Column({ type: 'int' })
  inspectorId!: number;

  @Column({ type: 'int', nullable: true })
  assigneeId!: number | null;

  @Column({ type: 'int', default: 7 })
  deadlineDays!: number;

  @Column({ type: 'date' })
  deadline!: string;

  @Column({ type: 'enum', enum: HazardStatus, default: HazardStatus.PendingAssign })
  status!: HazardStatus;

  @Column({ type: 'text', nullable: true })
  rectifyNote!: string | null;

  @Column({ type: 'text', nullable: true })
  reviewNote!: string | null;

  @Column({ type: 'json', nullable: true })
  timeline!: Array<{ at: string; label: string; actorId?: number; note?: string }> | null;

  @Column({ type: 'int', nullable: true, unique: true })
  escalatedIncidentId!: number | null;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
