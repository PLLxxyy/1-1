import { apiPaths } from '../constants/apiPaths';
import type { HazardEscalationResult, HazardQuery, HazardStats, SafetyHazard } from '../types';
import { SeverityLevel } from '../types/enums';
import { request, unwrap } from '../utils/request';

export const hazardApi = {
  list: (query: HazardQuery = {}) =>
    unwrap<SafetyHazard[]>(request.get(apiPaths.hazards.base, { params: query })),
  detail: (id: number) => unwrap<SafetyHazard>(request.get(apiPaths.hazards.detail(id))),
  stats: () => unwrap<HazardStats>(request.get(apiPaths.hazards.stats)),
  escalateOverdue: () =>
    unwrap<HazardEscalationResult>(request.post(apiPaths.hazards.escalate, {})),
  assign: (id: number, assigneeId: number, deadline: string, severity?: SeverityLevel) =>
    unwrap<SafetyHazard>(request.patch(apiPaths.hazards.assign(id), { assigneeId, deadline, severity })),
  rectify: (id: number, rectifyNote: string) =>
    unwrap<SafetyHazard>(request.patch(apiPaths.hazards.rectify(id), { rectifyNote })),
  review: (id: number, approved: boolean, note?: string) =>
    unwrap<SafetyHazard>(request.patch(apiPaths.hazards.review(id), { approved, note })),
};
