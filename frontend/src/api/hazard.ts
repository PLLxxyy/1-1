import { apiPaths } from '../constants/apiPaths';
import type { HazardStatus, PaginatedResult, SafetyHazard, SeverityLevel } from '../types';
import { request, unwrap } from '../utils/request';

export interface HazardListQuery {
  status?: HazardStatus;
  level?: SeverityLevel;
  page?: number;
  pageSize?: number;
}

export const hazardApi = {
  list: (query: HazardListQuery = {}) =>
    unwrap<PaginatedResult<SafetyHazard>>(request.get(apiPaths.hazards.base, { params: query })),
  detail: (id: number) => unwrap<SafetyHazard>(request.get(apiPaths.hazards.detail(id))),
  assign: (id: number, payload: { assigneeId: number; level?: SeverityLevel; deadlineDays?: number }) =>
    unwrap<SafetyHazard>(request.patch(apiPaths.hazards.assign(id), payload)),
  rectify: (id: number, note: string) =>
    unwrap<SafetyHazard>(request.patch(apiPaths.hazards.rectify(id), { note })),
  review: (id: number, approved: boolean, reason?: string) =>
    unwrap<SafetyHazard>(request.patch(apiPaths.hazards.review(id), { approved, reason })),
  escalateOverdue: () =>
    unwrap<{ escalated: number; items: SafetyHazard[]; failed: Array<{ id: number; reason: string }> }>(
      request.post(apiPaths.hazards.escalateOverdue),
    ),
};
