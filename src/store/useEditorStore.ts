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

  setSelectedId: (selectedId) => set({ selectedId }),
  setSelectedTransform: (selectedTransform) => set({ selectedTransform }),
  setNodes: (nodes) => set({ nodes }),
  setHistoryFlags: (canUndo, canRedo) => set({ canUndo, canRedo }),
}));
