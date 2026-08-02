import { create } from 'zustand';
import { hazardApi } from '../api/hazard';
import type { HazardQuery, SafetyHazard } from '../types';
import { SeverityLevel } from '../types/enums';

interface HazardState {
  hazards: SafetyHazard[];
  loading: boolean;
  query: HazardQuery;
  loadHazards: (query?: HazardQuery) => Promise<void>;
  escalateThenLoad: (query?: HazardQuery) => Promise<void>;
  assignHazard: (id: number, assigneeId: number, deadline: string, severity?: SeverityLevel) => Promise<void>;
  rectifyHazard: (id: number, rectifyNote: string) => Promise<void>;
  reviewHazard: (id: number, approved: boolean, note?: string) => Promise<void>;
}

export const useHazardStore = create<HazardState>((set, get) => ({
  hazards: [],
  loading: false,
  query: {},
  async loadHazards(query) {
    const nextQuery = query ?? get().query;
    set({ loading: true, query: nextQuery });
    try {
      set({ hazards: await hazardApi.list(nextQuery) });
    } finally {
      set({ loading: false });
    }
  },
  async escalateThenLoad(query) {
    // 页面加载时先触发超期升级，再拉取最新列表；升级失败不阻塞列表展示
    try {
      await hazardApi.escalateOverdue();
    } catch {
      // 升级为尽力而为，忽略错误继续加载
    }
    await get().loadHazards(query);
  },
  async assignHazard(id, assigneeId, deadline, severity) {
    await hazardApi.assign(id, assigneeId, deadline, severity);
    await get().loadHazards();
  },
  async rectifyHazard(id, rectifyNote) {
    await hazardApi.rectify(id, rectifyNote);
    await get().loadHazards();
  },
  async reviewHazard(id, approved, note) {
    await hazardApi.review(id, approved, note);
    await get().loadHazards();
  },
}));
