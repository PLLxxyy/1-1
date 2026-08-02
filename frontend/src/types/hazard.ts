import { HazardStatus, SeverityLevel } from './enums';

export interface HazardTimelineEntry {
  at: string;
  label: string;
  actorId?: number;
  note?: string;
}

export interface SafetyHazard {
  id: number;
  title: string;
  description: string | null;
  inspectionId: number;
  inspectionName: string;
  inspectionItemId: number;
  inspectionItemName: string;
  severity: SeverityLevel;
  status: HazardStatus;
  assigneeId: number | null;
  deadline: string | null;
  rectifyNote: string | null;
  createdById: number;
  timeline: HazardTimelineEntry[] | null;
  closedAt: string | null;
  escalated: boolean;
  escalatedIncidentId: number | null;
  escalatedAt: string | null;
  createdAt: string;
  updatedAt: string;
  overdue: boolean;
  overdueDays: number;
}

export interface HazardQuery {
  status?: HazardStatus;
  severity?: SeverityLevel;
}

export interface HazardStats {
  total: number;
  pendingReview: number;
  overdue: number;
  escalated: number;
}

export interface HazardEscalationResult {
  triggered: number;
  escalated: Array<{ hazardId: number; incidentId: number }>;
}
