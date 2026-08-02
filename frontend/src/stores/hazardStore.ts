import { create } from 'zustand';
import { hazardApi } from '../api/hazard';
import type { HazardQuery, SafetyHazard } from '../types';

interface HazardState {
  hazards: SafetyHazard[];
  total: number;
  loading: boolean;
  loadHazards: (query?: HazardQuery) => Promise<void>;
}

export const useHazardStore = create<HazardState>((set) => ({
  hazards: [],
  total: 0,
  loading: false,
  async loadHazards(query) {
    set({ loading: true });
    try {
      const result = await hazardApi.list(query);
      set({ hazards: result.items, total: result.total });
    } finally {
      set({ loading: false });
    }
  },
}));
