import { create } from 'zustand';
import { hazardApi } from '../api/hazard';
import type { HazardQuery, SafetyHazard } from '../types';

interface HazardState {
  hazards: SafetyHazard[];
  selectedHazard?: SafetyHazard;
  total: number;
  loading: boolean;
  loadHazards: (query?: HazardQuery) => Promise<void>;
  selectHazard: (id: number) => Promise<SafetyHazard>;
  refreshSelected: () => Promise<void>;
}

export const useHazardStore = create<HazardState>((set, get) => ({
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
  async selectHazard(id) {
    const hazard = await hazardApi.detail(id);
    set({ selectedHazard: hazard });
    return hazard;
  },
  async refreshSelected() {
    const current = get().selectedHazard;
    if (current) {
      const hazard = await hazardApi.detail(current.id);
      set({ selectedHazard: hazard });
    }
  },
}));
