import { create } from "zustand";
import type {
  EditorMode,
  EditSubMode,
  PaintSubMode,
  TransformMode,
  CameraViewPreset,
  ReferenceSlot,
  ReferencePlaneConfig,
  ProportionalFalloff,
  PrimitiveParams,
  EditMeasurement,
  SceneNodeData,
  TransformValues,
} from "../types/editor";

interface EditorState {
  projectId: string;
  projectName: string;
  lastSavedAt: number | null;

  mode: EditorMode;
  editSubMode: EditSubMode;
  paintSubMode: PaintSubMode;
  transformMode: TransformMode;
  cameraView: CameraViewPreset;
  snapEnabled: boolean;
  snapSize: number;
  mirrorX: boolean;
  xrayVertices: boolean;
  proportionalEnabled: boolean;
  proportionalRadius: number;
  proportionalFalloff: ProportionalFalloff;
  nudgeStep: number;
  pivotMode: boolean;
  activeColor: string;
  referencePlanes: Record<ReferenceSlot, ReferencePlaneConfig>;
  nodes: SceneNodeData[];
  selectedId: string | null;
  selectedIds: string[];
  selectedTransform: TransformValues | null;
  selectedDimensions: [number, number, number] | null;
  selectedPrimitiveParams: PrimitiveParams | null;
  editMeasurement: EditMeasurement | null;
  canUndo: boolean;
  canRedo: boolean;

  setProjectInfo: (id: string, name: string, savedAt?: number | null) => void;
  setProjectName: (name: string) => void;
  setLastSavedAt: (savedAt: number | null) => void;
  setMode: (mode: EditorMode) => void;
  setEditSubMode: (sub: EditSubMode) => void;
  setPaintSubMode: (sub: PaintSubMode) => void;
  setTransformMode: (mode: TransformMode) => void;
  setCameraView: (view: CameraViewPreset) => void;
  setSnapEnabled: (enabled: boolean) => void;
  toggleSnap: () => void;
  setSnapSize: (size: number) => void;
  setMirrorX: (mirror: boolean) => void;
  setXrayVertices: (xray: boolean) => void;
  setProportionalEnabled: (enabled: boolean) => void;
  setProportionalRadius: (radius: number) => void;
  setProportionalFalloff: (falloff: ProportionalFalloff) => void;
  setNudgeStep: (step: number) => void;
  setPivotMode: (pivot: boolean) => void;
  setActiveColor: (color: string) => void;
  updateReferencePlane: (
    slot: ReferenceSlot,
    patch: Partial<ReferencePlaneConfig>,
  ) => void;
  setNodes: (nodes: SceneNodeData[]) => void;
  setSelectedId: (id: string | null) => void;
  setSelectedIds: (ids: string[]) => void;
  toggleSelectedId: (id: string) => void;
  setSelectedTransform: (t: TransformValues | null) => void;
  setSelectedDimensions: (dims: [number, number, number] | null) => void;
  setSelectedPrimitiveParams: (params: PrimitiveParams | null) => void;
  setEditMeasurement: (m: EditMeasurement | null) => void;
  setHistoryFlags: (canUndo: boolean, canRedo: boolean) => void;
}

const defaultRefPlane = (): ReferencePlaneConfig => ({
  imageUrl: null,
  opacity: 0.45,
  scale: 2.0,
  offsetX: 0,
  offsetY: 0,
  visible: true,
});

export const useEditorStore = create<EditorState>((set) => ({
  projectId: crypto.randomUUID(),
  projectName: "Untitled_Asset",
  lastSavedAt: null,

  mode: "OBJECT",
  editSubMode: "VERTEX",
  paintSubMode: "FACE",
  transformMode: "translate",
  cameraView: "PERSP",
  snapEnabled: true,
  snapSize: 0.25,
  mirrorX: true,
  xrayVertices: false,
  proportionalEnabled: false,
  proportionalRadius: 0.6,
  proportionalFalloff: "SMOOTH",
  nudgeStep: 0.05,
  pivotMode: false,
  activeColor: "#f97316",
  referencePlanes: {
    front: defaultRefPlane(),
    side: defaultRefPlane(),
  },
  nodes: [],
  selectedId: null,
  selectedIds: [],
  selectedTransform: null,
  selectedDimensions: null,
  selectedPrimitiveParams: null,
  editMeasurement: null,
  canUndo: false,
  canRedo: false,

  setProjectInfo: (projectId, projectName, savedAt = null) =>
    set({ projectId, projectName, lastSavedAt: savedAt }),
  setProjectName: (projectName) => set({ projectName }),
  setLastSavedAt: (lastSavedAt) => set({ lastSavedAt }),
  setMode: (mode) => set({ mode, pivotMode: false, editMeasurement: null }),
  setEditSubMode: (editSubMode) => set({ editSubMode, editMeasurement: null }),
  setPaintSubMode: (paintSubMode) => set({ paintSubMode }),
  setTransformMode: (transformMode) => set({ transformMode }),
  setCameraView: (cameraView) => set({ cameraView }),
  setSnapEnabled: (snapEnabled) => set({ snapEnabled }),
  toggleSnap: () => set((s) => ({ snapEnabled: !s.snapEnabled })),
  setSnapSize: (snapSize) => set({ snapSize }),
  setMirrorX: (mirrorX) => set({ mirrorX }),
  setXrayVertices: (xrayVertices) => set({ xrayVertices }),
  setProportionalEnabled: (proportionalEnabled) => set({ proportionalEnabled }),
  setProportionalRadius: (proportionalRadius) =>
    set({
      proportionalRadius: Math.min(
        5,
        Math.max(0.05, Math.round(proportionalRadius * 1000) / 1000),
      ),
    }),
  setProportionalFalloff: (proportionalFalloff) => set({ proportionalFalloff }),
  setNudgeStep: (nudgeStep) => set({ nudgeStep: Math.max(0.001, nudgeStep) }),
  setPivotMode: (pivotMode) => set({ pivotMode }),
  setActiveColor: (activeColor) => set({ activeColor }),
  updateReferencePlane: (slot, patch) =>
    set((state) => ({
      referencePlanes: {
        ...state.referencePlanes,
        [slot]: { ...state.referencePlanes[slot], ...patch },
      },
    })),
  setNodes: (nodes) => set({ nodes }),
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
  setSelectedDimensions: (selectedDimensions) => set({ selectedDimensions }),
  setSelectedPrimitiveParams: (selectedPrimitiveParams) =>
    set({ selectedPrimitiveParams }),
  setEditMeasurement: (editMeasurement) => set({ editMeasurement }),
  setHistoryFlags: (canUndo, canRedo) => set({ canUndo, canRedo }),
}));
