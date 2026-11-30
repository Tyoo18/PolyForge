import { useState, useEffect } from "react";
import {
  Crosshair,
  FlipHorizontal,
  Layers,
  ArrowUpFromLine,
} from "lucide-react";
import { useEditorStore } from "../store/useEditorStore";
import { SceneManager } from "../engine/SceneManager";
import { InteractionManager } from "../engine/InteractionManager";
import { ColorManager } from "../engine/ColorManager";
import * as THREE from "three";

interface InspectorProps {
  sceneManager: SceneManager | null;
  interactionManager: InteractionManager | null;
}

const SWATCHES = [
  "#f4f4f5", // White
  "#71717a", // Stone Grey
  "#27272a", // Charcoal
  "#f97316", // Safety Orange
  "#ef4444", // Crimson
  "#eab308", // Ochre Yellow
  "#22c55e", // Foliage Green
  "#0ea5e9", // Sky Blue
  "#3b82f6", // Denim Blue
  "#f5c29b", // Light Skin
  "#c68642", // Medium Skin
  "#8d5524", // Wood / Dark Skin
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
    selectedTransform,
    setEditSubMode,
    setPaintSubMode,
    setMirrorX,
    setPivotMode,
    setActiveColor,
  } = useEditorStore();

  const [extrudeDist, setExtrudeDist] = useState("0.25");
  const [posInputs, setPosInputs] = useState(["0", "0", "0"]);
  const [rotInputs, setRotInputs] = useState(["0", "0", "0"]);
  const [scaleInputs, setScaleInputs] = useState(["1", "1", "1"]);

  useEffect(() => {
    if (!selectedTransform) return;
    setPosInputs(selectedTransform.position.map(String));
    setRotInputs(selectedTransform.rotation.map(String));
    setScaleInputs(selectedTransform.scale.map(String));
  }, [selectedTransform]);

  const commitVector = (
    axis: "position" | "rotation" | "scale",
    rawStrings: string[],
  ) => {
    if (!sceneManager || !interactionManager) return;
    const nums = rawStrings.map((v) => {
      const parsed = parseFloat(v);
      return Number.isFinite(parsed) ? parsed : axis === "scale" ? 1 : 0;
    }) as [number, number, number];
    sceneManager.updateSelectedTransform(axis, nums);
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

  const selectedObj = sceneManager?.getObjectById(selectedId) || null;
  const isMeshSelected = selectedObj instanceof THREE.Mesh;

  return (
    <aside className="w-72 bg-zinc-950 border-l border-zinc-800 flex flex-col shrink-0 overflow-y-auto">
      <div className="h-9 px-3 border-b border-zinc-800 flex items-center justify-between">
        <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
          Inspector — {mode}
        </span>
      </div>

      {/* 1. TRANSFORM SECTION (Always visible when an object/group is selected) */}
      <div className="p-3 border-b border-zinc-800 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-zinc-200">
            {selectedObj ? selectedObj.name : "No Selection"}
          </span>
          {selectedObj && mode === "OBJECT" && (
            <button
              onClick={() => setPivotMode(!pivotMode)}
              className={`flex items-center gap-1 px-2 py-1 text-[11px] rounded border transition-colors ${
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

        {selectedTransform ? (
          <div className="space-y-2">
            {(
              [
                {
                  label: "Position",
                  key: "position",
                  state: posInputs,
                  setter: setPosInputs,
                },
                {
                  label: "Rotation",
                  key: "rotation",
                  state: rotInputs,
                  setter: setRotInputs,
                },
                {
                  label: "Scale",
                  key: "scale",
                  state: scaleInputs,
                  setter: setScaleInputs,
                },
              ] as const
            ).map(({ label, key, state, setter }) => (
              <div key={key}>
                <div className="text-[11px] text-zinc-500 mb-1">{label}</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(["X", "Y", "Z"] as const).map((axisLabel, idx) => (
                    <div
                      key={axisLabel}
                      className="flex items-center bg-zinc-900 border border-zinc-800 rounded-xs px-1.5 py-1"
                    >
                      <span
                        className={`text-[10px] font-mono mr-1 ${
                          idx === 0
                            ? "text-red-400"
                            : idx === 1
                              ? "text-emerald-400"
                              : "text-sky-400"
                        }`}
                      >
                        {axisLabel}
                      </span>
                      <input
                        type="text"
                        value={state[idx]}
                        onChange={(e) => {
                          const next = [...state];
                          next[idx] = e.target.value;
                          setter(next);
                        }}
                        onBlur={() => commitVector(key, state)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") commitVector(key, state);
                        }}
                        className="w-full bg-transparent text-xs font-mono text-zinc-200 outline-none"
                      />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-zinc-500">
            Select a mesh or group to inspect transforms.
          </p>
        )}
      </div>

      {/* 2. EDIT MODE TOOLS */}
      {mode === "EDIT" && (
        <div className="p-3 border-b border-zinc-800 space-y-3">
          <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
            Box Modeling Tools
          </div>

          {!isMeshSelected ? (
            <div className="p-2.5 bg-zinc-900 border border-zinc-800 rounded text-xs text-amber-300">
              Select a Mesh (not a Group) to edit vertices or faces.
            </div>
          ) : (
            <>
              {/* Vertex vs Face Sub-mode */}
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

              {/* Mirror X Toggle */}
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

              {/* Extrude Face */}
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

              {/* Subdivide Mesh */}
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

      {/* 3. PAINT MODE TOOLS */}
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

          {/* Swatches */}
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

          {/* Custom Hex Picker */}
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
