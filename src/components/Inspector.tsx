import { useState, useEffect } from "react";
import {
  Crosshair,
  FlipHorizontal,
  Layers,
  ArrowUpFromLine,
  Scissors,
  Combine,
  SplitSquareHorizontal,
  ArrowLeftRight,
  Copy,
  Group,
  Ungroup,
} from "lucide-react";
import { useEditorStore } from "../store/useEditorStore";
import { SceneManager } from "../engine/SceneManager";
import { InteractionManager } from "../engine/InteractionManager";
import { ColorManager } from "../engine/ColorManager";
import { ScrubInput } from "./ScrubInput";
import type { BooleanOperation } from "../types/editor";
import * as THREE from "three";

interface InspectorProps {
  sceneManager: SceneManager | null;
  interactionManager: InteractionManager | null;
}

const SWATCHES = [
  "#f4f4f5",
  "#71717a",
  "#27272a",
  "#f97316",
  "#ef4444",
  "#eab308",
  "#22c55e",
  "#0ea5e9",
  "#3b82f6",
  "#f5c29b",
  "#c68642",
  "#8d5524",
];

export function Inspector({
  sceneManager,
  interactionManager,
}: InspectorProps) {
  const {
    mode,
    editSubMode,
    paintSubMode,
    mirrorX,
    pivotMode,
    activeColor,
    selectedId,
    selectedIds,
    selectedTransform,
    setEditSubMode,
    setPaintSubMode,
    setMirrorX,
    setPivotMode,
    setActiveColor,
  } = useEditorStore();

  const [extrudeDist, setExtrudeDist] = useState("0.25");
  const [boolError, setBoolError] = useState<string | null>(null);

  useEffect(() => {
    setBoolError(null);
  }, [selectedIds]);

  const handleScrubTransform = (
    axis: "position" | "rotation" | "scale",
    index: number,
    nextVal: number,
    commitHistory: boolean,
  ) => {
    if (!sceneManager || !interactionManager || !selectedTransform) return;
    const nextVec = [...selectedTransform[axis]] as [number, number, number];
    nextVec[index] = nextVal;
    sceneManager.updateSelectedTransform(axis, nextVec, commitHistory);
    interactionManager.refreshHelpers();
  };

  const handleFillWholeMesh = () => {
    if (!sceneManager || !selectedId) return;
    const obj = sceneManager.getObjectById(selectedId);
    if (obj instanceof THREE.Mesh) {
      ColorManager.paintWholeMesh(obj, activeColor);
      sceneManager.pushHistory();
    }
  };

  const handleBoolean = (op: BooleanOperation) => {
    if (!sceneManager || !interactionManager) return;
    const ok = sceneManager.applyBooleanOnSelected(op);
    if (!ok) {
      setBoolError("Boolean failed: ensure the two meshes overlap.");
    } else {
      setBoolError(null);
      interactionManager.refreshHelpers();
    }
  };

  const handleSwapBooleanOrder = () => {
    if (!sceneManager || !interactionManager || selectedIds.length !== 2)
      return;
    sceneManager.selectMultiple([selectedIds[1], selectedIds[0]]);
    interactionManager.refreshHelpers();
  };

  const handleAlign = (
    axis: "x" | "y" | "z",
    edge: "MIN" | "CENTER" | "MAX",
  ) => {
    if (!sceneManager || !interactionManager) return;
    sceneManager.alignSelected(axis, edge);
    interactionManager.refreshHelpers();
  };

  const selectedObj = sceneManager?.getObjectById(selectedId) || null;
  const isMeshSelected = selectedObj instanceof THREE.Mesh;
  const hasGroupSelected = selectedIds.some(
    (id) => sceneManager?.getObjectById(id) instanceof THREE.Group,
  );

  const boolMeshA =
    selectedIds.length === 2
      ? sceneManager?.getObjectById(selectedIds[0])
      : null;
  const boolMeshB =
    selectedIds.length === 2
      ? sceneManager?.getObjectById(selectedIds[1])
      : null;
  const canRunBoolean =
    mode === "OBJECT" &&
    boolMeshA instanceof THREE.Mesh &&
    boolMeshB instanceof THREE.Mesh;

  return (
    <aside className="w-72 bg-zinc-950 border-l border-zinc-800 flex flex-col shrink-0 overflow-y-auto">
      <div className="h-9 px-3 border-b border-zinc-800 flex items-center justify-between">
        <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
          Inspector — {mode}
        </span>
      </div>

      {/* 1. SELECTION & TRANSFORM */}
      <div className="p-3 border-b border-zinc-800 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-zinc-200 truncate">
            {selectedIds.length > 1
              ? `${selectedIds.length} Objects Selected`
              : selectedObj
                ? selectedObj.name
                : "No Selection"}
          </span>

          {selectedObj && selectedIds.length === 1 && mode === "OBJECT" && (
            <button
              onClick={() => setPivotMode(!pivotMode)}
              className={`flex items-center gap-1 px-2 py-1 text-[11px] rounded border shrink-0 transition-colors ${
                pivotMode
                  ? "bg-sky-500/20 border-sky-500 text-sky-300"
                  : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700"
              }`}
            >
              <Crosshair className="w-3 h-3" />
              <span>{pivotMode ? "Done Pivot" : "Edit Pivot"}</span>
            </button>
          )}
        </div>

        {/* Quick Actions: Duplicate, Group, Ungroup */}
        {selectedIds.length > 0 && mode === "OBJECT" && (
          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => {
                sceneManager?.duplicateSelected();
                interactionManager?.refreshHelpers();
              }}
              title="Duplicate (Ctrl+D)"
              className="flex items-center justify-center gap-1.5 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-200 rounded-xs"
            >
              <Copy className="w-3.5 h-3.5 text-orange-400" />
              <span>Duplicate</span>
            </button>

            {hasGroupSelected ? (
              <button
                onClick={() => {
                  sceneManager?.ungroupSelected();
                  interactionManager?.refreshHelpers();
                }}
                title="Ungroup (Ctrl+Backspace)"
                className="flex items-center justify-center gap-1.5 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-amber-300 rounded-xs"
              >
                <Ungroup className="w-3.5 h-3.5 text-amber-400" />
                <span>Ungroup</span>
              </button>
            ) : (
              <button
                onClick={() => {
                  sceneManager?.groupSelected();
                  interactionManager?.refreshHelpers();
                }}
                title="Group Selected (Ctrl+G)"
                className="flex items-center justify-center gap-1.5 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-200 rounded-xs"
              >
                <Group className="w-3.5 h-3.5 text-amber-400" />
                <span>Group</span>
              </button>
            )}
          </div>
        )}

        {/* Scrubbable Position / Rotation / Scale */}
        {selectedIds.length === 1 && selectedTransform ? (
          <div className="space-y-2">
            {(
              [
                {
                  label: "Position (drag or click)",
                  key: "position",
                  step: 0.05,
                  fine: 0.01,
                },
                { label: "Rotation (deg)", key: "rotation", step: 5, fine: 1 },
                {
                  label: "Scale",
                  key: "scale",
                  step: 0.05,
                  fine: 0.01,
                  min: 0.01,
                },
              ] as const
            ).map(({ label, key, step, fine, ...rest }) => (
              <div key={key}>
                <div className="text-[11px] text-zinc-500 mb-1">{label}</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(["X", "Y", "Z"] as const).map((axisLabel, idx) => (
                    <ScrubInput
                      key={axisLabel}
                      label={axisLabel}
                      labelColor={
                        idx === 0
                          ? "text-red-400"
                          : idx === 1
                            ? "text-emerald-400"
                            : "text-sky-400"
                      }
                      value={selectedTransform[key][idx]}
                      step={step}
                      fineStep={fine}
                      min={"min" in rest ? rest.min : undefined}
                      onChange={(val, commit) =>
                        handleScrubTransform(key, idx, val, commit)
                      }
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : selectedIds.length > 1 ? (
          <p className="text-[11px] text-zinc-400">
            Use Align below to flush edges, or drag viewport gizmo to move
            together.
          </p>
        ) : (
          <p className="text-xs text-zinc-500">
            Select a mesh or group to inspect transforms.
          </p>
        )}
      </div>

      {/* 2. ALIGNMENT TOOLS (Active when 2+ objects are selected) */}
      {selectedIds.length >= 2 && mode === "OBJECT" && (
        <div className="p-3 border-b border-zinc-800 space-y-2">
          <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
            Align Bounding Edges
          </div>

          <div className="space-y-1.5">
            {(
              [
                {
                  axis: "x",
                  color: "text-red-400",
                  minLabel: "Left (-X)",
                  maxLabel: "Right (+X)",
                },
                {
                  axis: "y",
                  color: "text-emerald-400",
                  minLabel: "Bottom (-Y)",
                  maxLabel: "Top (+Y)",
                },
                {
                  axis: "z",
                  color: "text-sky-400",
                  minLabel: "Back (-Z)",
                  maxLabel: "Front (+Z)",
                },
              ] as const
            ).map(({ axis, color, minLabel, maxLabel }) => (
              <div key={axis} className="flex items-center gap-1.5">
                <span
                  className={`w-4 text-[11px] font-mono font-bold uppercase ${color}`}
                >
                  {axis}
                </span>
                <div className="flex-1 grid grid-cols-3 gap-1">
                  <button
                    onClick={() => handleAlign(axis, "MIN")}
                    title={minLabel}
                    className="py-1 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] font-mono text-zinc-300 rounded-xs"
                  >
                    Min
                  </button>
                  <button
                    onClick={() => handleAlign(axis, "CENTER")}
                    title={`Center (${axis.toUpperCase()})`}
                    className="py-1 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] font-mono text-zinc-300 rounded-xs"
                  >
                    Center
                  </button>
                  <button
                    onClick={() => handleAlign(axis, "MAX")}
                    title={maxLabel}
                    className="py-1 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] font-mono text-zinc-300 rounded-xs"
                  >
                    Max
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. 3D BOOLEAN (CSG) PANEL */}
      {canRunBoolean && (
        <div className="p-3 border-b border-zinc-800 space-y-2.5 bg-zinc-900/40">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono uppercase tracking-wider text-orange-400">
              3D Boolean (CSG)
            </span>
            <button
              onClick={handleSwapBooleanOrder}
              title="Swap Base (A) and Cutter (B)"
              className="flex items-center gap-1 px-1.5 py-0.5 text-[11px] bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-300 rounded-xs"
            >
              <ArrowLeftRight className="w-3 h-3" />
              <span>Swap A/B</span>
            </button>
          </div>

          <div className="text-[11px] bg-zinc-950 border border-zinc-800 rounded-xs p-2 space-y-1 font-mono">
            <div className="truncate text-zinc-300">
              <span className="text-emerald-400">Base (A):</span>{" "}
              {boolMeshA.name}
            </div>
            <div className="truncate text-zinc-300">
              <span className="text-red-400">Tool (B):</span> {boolMeshB.name}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            <button
              onClick={() => handleBoolean("SUBTRACT")}
              title="Carve Tool (B) out of Base (A)"
              className="flex flex-col items-center gap-1 py-2 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-100 text-[11px] rounded-xs"
            >
              <Scissors className="w-3.5 h-3.5 text-red-400" />
              <span>Subtract</span>
            </button>
            <button
              onClick={() => handleBoolean("UNION")}
              title="Merge A and B into one solid mesh"
              className="flex flex-col items-center gap-1 py-2 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-100 text-[11px] rounded-xs"
            >
              <Combine className="w-3.5 h-3.5 text-emerald-400" />
              <span>Union</span>
            </button>
            <button
              onClick={() => handleBoolean("INTERSECT")}
              title="Keep only the overlapping volume"
              className="flex flex-col items-center gap-1 py-2 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-100 text-[11px] rounded-xs"
            >
              <SplitSquareHorizontal className="w-3.5 h-3.5 text-sky-400" />
              <span>Intersect</span>
            </button>
          </div>

          {boolError && <p className="text-[11px] text-red-400">{boolError}</p>}
        </div>
      )}

      {/* 4. EDIT MODE TOOLS */}
      {mode === "EDIT" && (
        <div className="p-3 border-b border-zinc-800 space-y-3">
          <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
            Box Modeling Tools
          </div>

          {!isMeshSelected ? (
            <div className="p-2.5 bg-zinc-900 border border-zinc-800 rounded text-xs text-amber-300">
              Select a single Mesh (not a Group) to edit vertices or faces.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-1 bg-zinc-900 p-0.5 border border-zinc-800 rounded">
                {(["VERTEX", "FACE"] as const).map((sub) => (
                  <button
                    key={sub}
                    onClick={() => setEditSubMode(sub)}
                    className={`py-1 text-xs rounded-xs font-medium ${
                      editSubMode === sub
                        ? "bg-orange-500 text-zinc-950 font-semibold"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {sub === "VERTEX" ? "Vertices" : "Faces"}
                  </button>
                ))}
              </div>

              <button
                onClick={() => setMirrorX(!mirrorX)}
                className={`w-full flex items-center justify-between px-2.5 py-2 text-xs rounded border ${
                  mirrorX
                    ? "bg-sky-500/15 border-sky-500/60 text-sky-300"
                    : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700"
                }`}
              >
                <span className="flex items-center gap-2">
                  <FlipHorizontal className="w-3.5 h-3.5" />
                  <span>Mirror X-Axis</span>
                </span>
                <span className="font-mono text-[10px]">
                  {mirrorX ? "ON" : "OFF"}
                </span>
              </button>

              <div className="space-y-1.5 pt-1">
                <div className="text-[11px] text-zinc-400">
                  Extrude Selected Face
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    step="0.05"
                    value={extrudeDist}
                    onChange={(e) => setExtrudeDist(e.target.value)}
                    className="w-20 bg-zinc-900 border border-zinc-800 rounded-xs px-2 py-1.5 text-xs font-mono text-zinc-200 outline-none"
                  />
                  <button
                    onClick={() =>
                      interactionManager?.extrudeSelectedFaces(
                        parseFloat(extrudeDist) || 0.25,
                      )
                    }
                    disabled={editSubMode !== "FACE"}
                    className="flex-1 flex items-center justify-center gap-1.5 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-zinc-100 text-xs font-medium rounded-xs py-1.5"
                  >
                    <ArrowUpFromLine className="w-3.5 h-3.5 text-orange-400" />
                    <span>Extrude</span>
                  </button>
                </div>
              </div>

              <button
                onClick={() => interactionManager?.subdivideSelectedMesh()}
                className="w-full flex items-center justify-center gap-2 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 text-xs py-2 rounded-xs"
              >
                <Layers className="w-3.5 h-3.5 text-orange-400" />
                <span>Subdivide Mesh (1→4)</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* 5. PAINT MODE TOOLS */}
      {mode === "PAINT" && (
        <div className="p-3 border-b border-zinc-800 space-y-3">
          <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
            Vertex Color Paint
          </div>

          <div className="grid grid-cols-2 gap-1 bg-zinc-900 p-0.5 border border-zinc-800 rounded">
            {(["FACE", "OBJECT"] as const).map((sub) => (
              <button
                key={sub}
                onClick={() => setPaintSubMode(sub)}
                className={`py-1 text-xs rounded-xs font-medium ${
                  paintSubMode === sub
                    ? "bg-orange-500 text-zinc-950 font-semibold"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {sub === "FACE" ? "Per-Face" : "Whole Object"}
              </button>
            ))}
          </div>

          <button
            onClick={() => setMirrorX(!mirrorX)}
            className={`w-full flex items-center justify-between px-2.5 py-1.5 text-xs rounded border ${
              mirrorX
                ? "bg-sky-500/15 border-sky-500/60 text-sky-300"
                : "bg-zinc-900 border-zinc-800 text-zinc-300"
            }`}
          >
            <span className="flex items-center gap-2">
              <FlipHorizontal className="w-3.5 h-3.5" />
              <span>Symmetric Paint (X)</span>
            </span>
            <span className="font-mono text-[10px]">
              {mirrorX ? "ON" : "OFF"}
            </span>
          </button>

          <div className="grid grid-cols-6 gap-1.5">
            {SWATCHES.map((hex) => (
              <button
                key={hex}
                onClick={() => setActiveColor(hex)}
                style={{ backgroundColor: hex }}
                className={`h-7 rounded-xs border ${
                  activeColor.toLowerCase() === hex.toLowerCase()
                    ? "border-white scale-105 ring-1 ring-orange-500"
                    : "border-zinc-700"
                }`}
              />
            ))}
          </div>

          <div className="flex items-center gap-2">
            <input
              type="color"
              value={activeColor}
              onChange={(e) => setActiveColor(e.target.value)}
              className="w-9 h-8 bg-transparent border border-zinc-700 rounded-xs cursor-pointer"
            />
            <input
              type="text"
              value={activeColor}
              onChange={(e) => setActiveColor(e.target.value)}
              className="flex-1 bg-zinc-900 border border-zinc-800 rounded-xs px-2 py-1.5 text-xs font-mono text-zinc-200 outline-none"
            />
          </div>

          {isMeshSelected && (
            <button
              onClick={handleFillWholeMesh}
              className="w-full py-1.5 bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-100 rounded-xs"
            >
              Fill Selected Mesh
            </button>
          )}
        </div>
      )}
    </aside>
  );
}

export default Inspector;
