import { create } from 'zustand';
import { inspectionApi } from '../api/inspection';
import type {
  InspectionExecuteResult,
  InspectionItem,
  SafetyInspection,
} from '../types';

interface InspectionState {
  inspections: SafetyInspection[];
  loading: boolean;
  loadInspections: () => Promise<void>;
  executeInspection: (id: number, items: InspectionItem[]) => Promise<InspectionExecuteResult>;
}

export const useInspectionStore = create<InspectionState>((set) => ({
  inspections: [],
  loading: false,
  async loadInspections() {
    set({ loading: true });
    try {
      set({ inspections: await inspectionApi.list() });
    } finally {
      set({ loading: false });
    }
  },
  async executeInspection(id, items) {
    const result = await inspectionApi.execute(id, items);
    set({ inspections: await inspectionApi.list() });
    return result;
  },
}));
