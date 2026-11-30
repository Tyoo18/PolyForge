import { create } from "zustand";
import type {
  EditorMode,
  EditSubMode,
  PaintSubMode,
  TransformMode,
  SceneNodeData,
  TransformValues,
} from "../types/editor";

interface EditorState {
  mode: EditorMode;
  editSubMode: EditSubMode;
  paintSubMode: PaintSubMode;
  transformMode: TransformMode;
  snapEnabled: boolean;
  snapSize: number;
  mirrorX: boolean;
  pivotMode: boolean;
  activeColor: string;

  selectedId: string | null;
  selectedIds: string[];
  selectedTransform: TransformValues | null;
  nodes: SceneNodeData[];

  canUndo: boolean;
  canRedo: boolean;

  setMode: (mode: EditorMode) => void;
  setEditSubMode: (subMode: EditSubMode) => void;
  setPaintSubMode: (subMode: PaintSubMode) => void;
  setTransformMode: (mode: TransformMode) => void;
  setSnapEnabled: (enabled: boolean) => void;
  setSnapSize: (size: number) => void;
  setMirrorX: (enabled: boolean) => void;
  setPivotMode: (enabled: boolean) => void;
  setActiveColor: (hex: string) => void;

  setSelectedId: (id: string | null) => void;
  setSelectedIds: (ids: string[]) => void;
  toggleSelectedId: (id: string) => void;
  setSelectedTransform: (transform: TransformValues | null) => void;
  setNodes: (nodes: SceneNodeData[]) => void;
  setHistoryFlags: (canUndo: boolean, canRedo: boolean) => void;
}

export const useEditorStore = create<EditorState>((set) => ({
  mode: "OBJECT",
  editSubMode: "VERTEX",
  paintSubMode: "FACE",
  transformMode: "translate",
  snapEnabled: true,
  snapSize: 0.25,
  mirrorX: false,
  pivotMode: false,
  activeColor: "#f97316",

  selectedId: null,
  selectedIds: [],
  selectedTransform: null,
  nodes: [],

  canUndo: false,
  canRedo: false,

  setMode: (mode) => set({ mode, pivotMode: false }),
  setEditSubMode: (editSubMode) => set({ editSubMode }),
  setPaintSubMode: (paintSubMode) => set({ paintSubMode }),
  setTransformMode: (transformMode) => set({ transformMode }),
  setSnapEnabled: (snapEnabled) => set({ snapEnabled }),
  setSnapSize: (snapSize) => set({ snapSize }),
  setMirrorX: (mirrorX) => set({ mirrorX }),
  setPivotMode: (pivotMode) => set({ pivotMode }),
  setActiveColor: (activeColor) => set({ activeColor }),

  setSelectedId: (id) =>
    set({
      selectedId: id,
      selectedIds: id ? [id] : [],
      pivotMode: false,
    }),

  setSelectedIds: (ids) => {
    const unique = Array.from(new Set(ids));
    set({
      selectedIds: unique,
      selectedId: unique.length > 0 ? unique[unique.length - 1] : null,
      pivotMode: false,
    });
  },

  toggleSelectedId: (id) =>
    set((state) => {
      const exists = state.selectedIds.includes(id);
      const next = exists
        ? state.selectedIds.filter((item) => item !== id)
        : [...state.selectedIds, id];
      return {
        selectedIds: next,
        selectedId: next.length > 0 ? next[next.length - 1] : null,
        pivotMode: false,
      };
    }),

  setSelectedTransform: (selectedTransform) => set({ selectedTransform }),
  setNodes: (nodes) => set({ nodes }),
  setHistoryFlags: (canUndo, canRedo) => set({ canUndo, canRedo }),
}));
