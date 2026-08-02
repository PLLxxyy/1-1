import { apiPaths } from '../constants/apiPaths';
import type {
  HazardQuery,
  PaginatedResult,
  SafetyHazard,
} from '../types';
import { request, unwrap } from '../utils/request';

export interface EscalateOverdueResult {
  escalatedCount: number;
  items: Array<{ hazardId: number; incidentId: number }>;
}

export const hazardApi = {
  list: (query: HazardQuery = {}) =>
    unwrap<PaginatedResult<SafetyHazard>>(
      request.get(apiPaths.hazards.base, { params: query }),
    ),
  detail: (id: number) =>
    unwrap<SafetyHazard>(request.get(apiPaths.hazards.detail(id))),
  assign: (id: number, payload: { assigneeId: number; deadlineDays?: number; note?: string }) =>
    unwrap<SafetyHazard>(request.patch(apiPaths.hazards.assign(id), payload)),
  rectify: (id: number, payload: { rectificationNote: string; photoUrls?: string[] }) =>
    unwrap<SafetyHazard>(request.patch(apiPaths.hazards.rectify(id), payload)),
  review: (id: number, payload: { approved: boolean; reason?: string }) =>
    unwrap<SafetyHazard>(request.patch(apiPaths.hazards.review(id), payload)),
  escalate: (id: number) =>
    unwrap<SafetyHazard>(request.post(apiPaths.hazards.escalate(id))),
  escalateOverdue: () =>
    unwrap<EscalateOverdueResult>(request.post(apiPaths.hazards.escalateOverdue)),
};
