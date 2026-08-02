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
  inspectionId!: number;

  @Column({ type: 'varchar', length: 160 })
  inspectionName!: string;

  @Column({ type: 'int' })
  inspectionItemId!: number;

  @Column({ type: 'varchar', length: 160 })
  inspectionItemName!: string;

  @Column({ type: 'enum', enum: SeverityLevel, default: SeverityLevel.Minor })
  severity!: SeverityLevel;

  @Column({ type: 'enum', enum: HazardStatus, default: HazardStatus.Pending })
  status!: HazardStatus;

  @Column({ type: 'int', nullable: true })
  assigneeId!: number | null;

  @Column({ type: 'date', nullable: true })
  deadline!: string | null;

  @Column({ type: 'text', nullable: true })
  rectifyNote!: string | null;

  @Column({ type: 'int' })
  createdById!: number;

  @Column({ type: 'json', nullable: true })
  timeline!: Array<{ at: string; label: string; actorId?: number; note?: string }> | null;

  @Column({ type: 'datetime', nullable: true })
  closedAt!: Date | null;

  @Column({ type: 'boolean', default: false })
  escalated!: boolean;

  @Column({ type: 'int', nullable: true })
  escalatedIncidentId!: number | null;

  @Column({ type: 'datetime', nullable: true })
  escalatedAt!: Date | null;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
