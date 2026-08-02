import { apiPaths } from '../constants/apiPaths';
import type {
  EscalateResult,
  HazardQuery,
  HazardStats,
  PaginatedResult,
  SafetyHazard,
} from '../types';
import { SeverityLevel } from '../types/enums';
import { request, unwrap } from '../utils/request';

export const hazardApi = {
  list: (query: HazardQuery = {}) =>
    unwrap<PaginatedResult<SafetyHazard>>(request.get(apiPaths.hazards.base, { params: query })),
  detail: (id: number) => unwrap<SafetyHazard>(request.get(apiPaths.hazards.detail(id))),
  stats: () => unwrap<HazardStats>(request.get(apiPaths.hazards.stats)),
  escalate: () => unwrap<EscalateResult>(request.post(apiPaths.hazards.escalate)),
  assign: (id: number, assigneeId: number, deadline: string, level?: SeverityLevel) =>
    unwrap<SafetyHazard>(
      request.patch(apiPaths.hazards.assign(id), { assigneeId, deadline, level }),
    ),
  rectify: (id: number, rectificationNote: string, rectificationPhotoUrls?: string[]) =>
    unwrap<SafetyHazard>(
      request.patch(apiPaths.hazards.rectify(id), { rectificationNote, rectificationPhotoUrls }),
    ),
  review: (id: number, approved: boolean, note?: string) =>
    unwrap<SafetyHazard>(request.patch(apiPaths.hazards.review(id), { approved, note })),
};
