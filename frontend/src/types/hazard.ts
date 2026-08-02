import { HazardStatus, SeverityLevel } from './enums';

export interface HazardTimelineItem {
  at: string;
  label: string;
  actorId?: number;
  note?: string;
}

export interface SafetyHazard {
  id: number;
  inspectionId: number;
  inspectionName: string;
  itemName: string;
  level: SeverityLevel;
  inspectorId: number;
  assigneeId: number | null;
  deadlineDays: number;
  deadline: string;
  status: HazardStatus;
  rectifyNote: string | null;
  reviewNote: string | null;
  timeline: HazardTimelineItem[] | null;
  overdue: boolean;
  escalatedIncidentId: number | null;
  createdAt: string;
  updatedAt: string;
}

export const hazardStatusLabels: Record<HazardStatus, string> = {
  [HazardStatus.PendingAssign]: '待指派',
  [HazardStatus.Rectifying]: '整改中',
  [HazardStatus.PendingReview]: '待复核',
  [HazardStatus.Closed]: '已关闭',
};
