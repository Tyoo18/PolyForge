export type EditorMode = "OBJECT" | "EDIT" | "PAINT";
export type EditSubMode = "VERTEX" | "EDGE" | "FACE";
export type PaintSubMode = "FACE" | "OBJECT";
export type TransformMode = "translate" | "rotate" | "scale";
export type PrimitiveType = "box" | "cylinder" | "icosphere" | "cone" | "plane";
export type BooleanOperation = "SUBTRACT" | "UNION" | "INTERSECT";
export type CameraViewPreset = "PERSP" | "FRONT" | "SIDE" | "TOP";
export type ReferenceSlot = "front" | "side";
export type ProportionalFalloff = "SMOOTH" | "LINEAR" | "SHARP";

export interface ReferencePlaneConfig {
  imageUrl: string | null;
  opacity: number;
  scale: number;
  offsetX: number;
  offsetY: number;
  visible: boolean;
}

export interface SceneNodeData {
  id: string;
  name: string;
  type: "group" | "mesh";
  visible: boolean;
  children: SceneNodeData[];
}

export interface TransformValues {
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
}

export interface SerializedNode {
  id: string;
  name: string;
  type: "group" | "mesh";
  visible: boolean;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  children: SerializedNode[];
  geometry?: {
    positions: number[];
    normals: number[];
    colors: number[];
  };
}

export interface SavedProjectRecord {
  id: string;
  name: string;
  updatedAt: number;
  nodeCount: number;
  nodes: SerializedNode[];
}
