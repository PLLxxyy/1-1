import { HazardLevel, HazardStatus } from './enums';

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
  level: HazardLevel;
  status: HazardStatus;
  sourceInspectionId: number;
  sourceItemId: number | null;
  inspectorId: number | null;
  assigneeId: number | null;
  reviewerId: number | null;
  deadline: string | null;
  rectificationNote: string | null;
  rectificationPhotoUrls: string[] | null;
  submittedAt: string | null;
  closedAt: string | null;
  returnReason: string | null;
  escalationIncidentId: number | null;
  escalatedAt: string | null;
  timeline: HazardTimelineEntry[];
  createdAt: string;
  updatedAt: string;
  overdue: boolean;
  escalated: boolean;
}

export interface HazardQuery {
  status?: HazardStatus;
  level?: HazardLevel;
  keyword?: string;
  page?: number;
  pageSize?: number;
}
