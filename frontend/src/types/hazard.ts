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
  sourceInspectionId: number;
  sourceItemName: string;
  area: string;
  level: SeverityLevel;
  inspectorId: number;
  assigneeId: number | null;
  deadline: string | null;
  status: HazardStatus;
  rectificationNote: string | null;
  rectificationPhotoUrls: string[] | null;
  reviewNote: string | null;
  reopenCount: number;
  escalatedAt: string | null;
  escalatedIncidentId: number | null;
  timeline: HazardTimelineEntry[] | null;
  isOverdue: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface HazardQuery {
  status?: HazardStatus;
  level?: SeverityLevel;
  page?: number;
  pageSize?: number;
}

export interface HazardStats {
  total: number;
  statusCounts: Array<{ status: HazardStatus; count: number }>;
  overdueCount: number;
  escalatedCount: number;
  levelCounts: Array<{ level: SeverityLevel; count: number }>;
  pendingReviewCount: number;
}

export interface EscalateResult {
  escalated: number;
  skipped: number;
  failed: number;
  incidentIds: number[];
  errors: Array<{ hazardId: number; reason: string }>;
}
