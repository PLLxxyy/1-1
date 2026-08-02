import { create } from 'zustand';
import { hazardApi, HazardListQuery } from '../api/hazard';
import type { SafetyHazard } from '../types';

interface HazardState {
  hazards: SafetyHazard[];
  total: number;
  loading: boolean;
  loadHazards: (query?: HazardListQuery) => Promise<void>;
}

export const useHazardStore = create<HazardState>((set) => ({
  hazards: [],
  total: 0,
  loading: false,
  async loadHazards(query = {}) {
    set({ loading: true });
    try {
      const result = await hazardApi.list(query);
      set({ hazards: result.items, total: result.total });
    } finally {
      set({ loading: false });
    }
  },
}));
