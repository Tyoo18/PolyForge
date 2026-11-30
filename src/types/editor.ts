export type EditorMode = "OBJECT" | "EDIT" | "PAINT";
export type EditSubMode = "VERTEX" | "FACE";
export type PaintSubMode = "FACE" | "OBJECT";
export type TransformMode = "translate" | "rotate" | "scale";
export type PrimitiveType = "box" | "cylinder" | "cone" | "plane";
export type BooleanOperation = "SUBTRACT" | "UNION" | "INTERSECT";

export interface SceneNodeData {
  id: string;
  name: string;
  type: "group" | "mesh";
  visible: boolean;
  children: SceneNodeData[];
}

export interface TransformValues {
  position: [number, number, number];
  rotation: [number, number, number]; // in degrees for UI display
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
  geometry?: {
    positions: number[];
    normals: number[];
    colors: number[];
  };
  children: SerializedNode[];
}
