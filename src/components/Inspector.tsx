import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import {
  Crosshair,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FolderPlus,
  ImagePlus,
  Layers,
  MinusSquare,
  PlusSquare,
  Combine,
  Scissors,
  Sliders,
  Sparkles,
  Trash2,
  Ungroup,
  Copy,
  Compass,
  PaintBucket,
} from "lucide-react";
import { useEditorStore } from "../store/useEditorStore";
import { SceneManager } from "../engine/SceneManager";
import { InteractionManager } from "../engine/InteractionManager";
import type {
  EditSubMode,
  PaintSubMode,
  PrimitiveParams,
  ProportionalFalloff,
  ReferenceSlot,
} from "../types/editor";

interface InspectorProps {
  sceneManager: SceneManager | null;
  interactionManager: InteractionManager | null;
}

const SWATCH_COLORS = [
  "#f97316",
  "#ef4444",
  "#eab308",
  "#22c55e",
  "#06b6d4",
  "#3b82f6",
  "#8b5cf6",
  "#ec4899",
  "#f4f4f5",
  "#a1a1aa",
  "#52525b",
  "#27272a",
  "#92400e",
  "#78350f",
  "#1e293b",
  "#09090b",
];

function NumField({
  label,
  value,
  step = 0.05,
  min,
  max,
  integer = false,
  accentClass = "text-zinc-400",
  onChange,
}: {
  label: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
  integer?: boolean;
  accentClass?: string;
  onChange: (val: number) => void;
}) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setText(String(Math.round(value * 1000) / 1000));
    }
  }, [value, focused]);

  const commit = (raw: string) => {
    let parsed = integer ? parseInt(raw, 10) : parseFloat(raw);
    if (Number.isNaN(parsed)) {
      setText(String(Math.round(value * 1000) / 1000));
      return;
    }
    if (min !== undefined) parsed = Math.max(min, parsed);
    if (max !== undefined) parsed = Math.min(max, parsed);
    onChange(parsed);
    setText(String(Math.round(parsed * 1000) / 1000));
  };

  return (
    <label className="flex items-center bg-zinc-900 border border-zinc-800 focus-within:border-orange-500/70 rounded px-1.5 py-1 gap-1">
      <span
        className={`font-mono text-[10px] font-semibold select-none ${accentClass}`}
      >
        {label}
      </span>
      <input
        type="number"
        step={step}
        min={min}
        max={max}
        value={text}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          commit(text);
        }}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          const num = integer ? parseInt(next, 10) : parseFloat(next);
          if (!Number.isNaN(num)) {
            let clamped = num;
            if (min !== undefined) clamped = Math.max(min, clamped);
            if (max !== undefined) clamped = Math.min(max, clamped);
            onChange(clamped);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            (e.target as HTMLInputElement).blur();
          }
        }}
        className="w-full bg-transparent font-mono text-[11px] text-zinc-100 outline-none text-right tabular-nums"
      />
    </label>
  );
}

export function Inspector({
  sceneManager,
  interactionManager,
}: InspectorProps) {
  const {
    mode,
    editSubMode,
    paintSubMode,
    selectedId,
    selectedIds,
    selectedTransform,
    selectedDimensions,
    selectedPrimitiveParams,
    nodes,
    mirrorX,
    xrayVertices,
    proportionalEnabled,
    proportionalRadius,
    proportionalFalloff,
    nudgeStep,
    pivotMode,
    activeColor,
    referencePlanes,
    setEditSubMode,
    setPaintSubMode,
    setMirrorX,
    setXrayVertices,
    setProportionalEnabled,
    setProportionalRadius,
    setProportionalFalloff,
    setNudgeStep,
    setPivotMode,
    setActiveColor,
    updateReferencePlane,
  } = useEditorStore();

  const [extrudeDist, setExtrudeDist] = useState(0.25);
  const frontFileRef = useRef<HTMLInputElement>(null);
  const sideFileRef = useRef<HTMLInputElement>(null);

  const findNodeName = (
    list: typeof nodes,
    id: string | null,
  ): string | null => {
    if (!id) return null;
    for (const n of list) {
      if (n.id === id) return n.name;
      const child = findNodeName(n.children, id);
      if (child) return child;
    }
    return null;
  };

  const selectedName = findNodeName(nodes, selectedId);

  const updateParam = (patch: Record<string, unknown>) => {
    if (!sceneManager) return;
    sceneManager.updateSelectedPrimitiveParams(patch, true);
    interactionManager?.refreshHelpers();
  };

  const computeConeAngleDeg = (params: PrimitiveParams): number | null => {
    if (params.type === "cone") {
      const r = params.bottomDiameter * 0.5;
      if (params.height <= 1e-5) return 180;
      return THREE.MathUtils.radToDeg(2 * Math.atan2(r, params.height));
    }
    if (params.type === "cylinder") {
      const rDiff = Math.abs(params.topDiameter - params.bottomDiameter) * 0.5;
      if (params.height <= 1e-5) return 180;
      return THREE.MathUtils.radToDeg(2 * Math.atan2(rDiff, params.height));
    }
    return null;
  };

  const handleFillObjectColor = () => {
    if (!sceneManager || !selectedId) return;
    const obj = sceneManager.getObjectById(selectedId);
    if (!obj) return;
    const col = new THREE.Color(activeColor);

    obj.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        const pos = child.geometry.getAttribute("position");
        if (!pos) return;
        const colors = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) {
          colors[i * 3] = col.r;
          colors[i * 3 + 1] = col.g;
          colors[i * 3 + 2] = col.b;
        }
        child.geometry.setAttribute(
          "color",
          new THREE.BufferAttribute(colors, 3),
        );
      }
    });
    sceneManager.pushHistory();
  };

  const handleRefUpload = (slot: ReferenceSlot, file?: File) => {
    if (!file || !sceneManager) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        sceneManager.setReferenceImage(slot, reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const coneAngle = selectedPrimitiveParams
    ? computeConeAngleDeg(selectedPrimitiveParams)
    : null;

  return (
    <aside className="w-72 bg-zinc-950 border-l border-zinc-800 flex flex-col shrink-0 select-none overflow-hidden">
      {/* Header */}
      <div className="px-3 py-2 border-b border-zinc-800 flex items-center justify-between">
        <span className="font-mono text-[10px] font-semibold tracking-wider uppercase text-zinc-400">
          Inspector — {mode}
        </span>
        {selectedIds.length > 1 && (
          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-orange-500/20 text-orange-300">
            {selectedIds.length} Selected
          </span>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {/* Empty Selection State */}
        {selectedIds.length === 0 && (
          <div className="py-4 border-b border-zinc-800/80">
            <div className="text-xs font-medium text-zinc-300">
              No Selection
            </div>
            <p className="text-[11px] text-zinc-500 mt-1">
              Select a mesh or group to inspect transforms & shape parameters.
            </p>
          </div>
        )}

        {/* Single Selection Title */}
        {selectedIds.length === 1 && selectedName && (
          <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
            <span className="font-mono text-xs font-semibold text-zinc-100 truncate">
              {selectedName}
            </span>
            {selectedPrimitiveParams && (
              <span className="font-mono text-[9px] uppercase px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                {selectedPrimitiveParams.type}
              </span>
            )}
          </div>
        )}

        {/* CONTEXTUAL PARAMETRIC SHAPE PARAMETERS (Object Mode) */}
        {mode === "OBJECT" &&
          selectedIds.length === 1 &&
          selectedPrimitiveParams && (
            <section className="p-2.5 bg-zinc-900/70 border border-zinc-800 rounded space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Sliders className="w-3.5 h-3.5 text-orange-400" />
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-200">
                    Shape Parameters
                  </span>
                </div>
                <span className="font-mono text-[9px] text-zinc-500">
                  Parametric
                </span>
              </div>

              {/* CYLINDER PARAMETERS */}
              {selectedPrimitiveParams.type === "cylinder" && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-1.5">
                    <NumField
                      label="Top Ø"
                      value={selectedPrimitiveParams.topDiameter}
                      min={0}
                      step={0.05}
                      accentClass="text-sky-400"
                      onChange={(v) => updateParam({ topDiameter: v })}
                    />
                    <NumField
                      label="Bot Ø"
                      value={selectedPrimitiveParams.bottomDiameter}
                      min={0}
                      step={0.05}
                      accentClass="text-emerald-400"
                      onChange={(v) => updateParam({ bottomDiameter: v })}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <NumField
                      label="Height"
                      value={selectedPrimitiveParams.height}
                      min={0.01}
                      step={0.05}
                      accentClass="text-orange-400"
                      onChange={(v) => updateParam({ height: v })}
                    />
                    <NumField
                      label="H-Segs"
                      value={selectedPrimitiveParams.heightSegments}
                      min={1}
                      max={32}
                      step={1}
                      integer
                      onChange={(v) => updateParam({ heightSegments: v })}
                    />
                  </div>

                  {/* Radial Sides Slider + Input */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-zinc-400">Radial Sides</span>
                      <span className="font-mono text-zinc-200">
                        {selectedPrimitiveParams.radialSegments}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={3}
                      max={64}
                      step={1}
                      value={selectedPrimitiveParams.radialSegments}
                      onChange={(e) =>
                        updateParam({
                          radialSegments: parseInt(e.target.value, 10),
                        })
                      }
                      className="w-full accent-orange-500 h-1.5 bg-zinc-800 rounded cursor-pointer"
                    />
                  </div>

                  {/* Open Ended Toggle */}
                  <button
                    onClick={() =>
                      updateParam({
                        openEnded: !selectedPrimitiveParams.openEnded,
                      })
                    }
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded border text-xs transition-colors ${
                      selectedPrimitiveParams.openEnded
                        ? "bg-orange-500/15 border-orange-500/40 text-orange-200"
                        : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <span>Open Ended (Hollow)</span>
                    <span className="font-mono text-[10px] font-semibold uppercase">
                      {selectedPrimitiveParams.openEnded ? "ON" : "OFF"}
                    </span>
                  </button>

                  {/* Live Taper Angle + Snap 60° */}
                  {coneAngle !== null && (
                    <div className="flex items-center justify-between pt-1 border-t border-zinc-800/80">
                      <div className="flex items-center gap-1.5 text-[11px]">
                        <Compass className="w-3.5 h-3.5 text-amber-400" />
                        <span className="text-zinc-400">Angle:</span>
                        <span className="font-mono font-semibold text-zinc-100">
                          {coneAngle.toFixed(1)}°
                        </span>
                      </div>
                      <button
                        onClick={() => {
                          sceneManager?.snapSelectedPrimitiveTo60Deg();
                          interactionManager?.refreshHelpers();
                        }}
                        title="Adjust height so wall taper angle equals exactly 60°"
                        className="px-2 py-1 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 font-mono text-[10px] font-semibold rounded transition-colors"
                      >
                        Snap 60°
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* CONE PARAMETERS */}
              {selectedPrimitiveParams.type === "cone" && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-1.5">
                    <NumField
                      label="Bot Ø"
                      value={selectedPrimitiveParams.bottomDiameter}
                      min={0.01}
                      step={0.05}
                      accentClass="text-emerald-400"
                      onChange={(v) => updateParam({ bottomDiameter: v })}
                    />
                    <NumField
                      label="Height"
                      value={selectedPrimitiveParams.height}
                      min={0.01}
                      step={0.05}
                      accentClass="text-orange-400"
                      onChange={(v) => updateParam({ height: v })}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <NumField
                      label="Sides"
                      value={selectedPrimitiveParams.radialSegments}
                      min={3}
                      max={64}
                      step={1}
                      integer
                      onChange={(v) => updateParam({ radialSegments: v })}
                    />
                    <NumField
                      label="H-Segs"
                      value={selectedPrimitiveParams.heightSegments}
                      min={1}
                      max={32}
                      step={1}
                      integer
                      onChange={(v) => updateParam({ heightSegments: v })}
                    />
                  </div>

                  <button
                    onClick={() =>
                      updateParam({
                        openEnded: !selectedPrimitiveParams.openEnded,
                      })
                    }
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded border text-xs transition-colors ${
                      selectedPrimitiveParams.openEnded
                        ? "bg-orange-500/15 border-orange-500/40 text-orange-200"
                        : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <span>Open Base (Hollow)</span>
                    <span className="font-mono text-[10px] font-semibold uppercase">
                      {selectedPrimitiveParams.openEnded ? "ON" : "OFF"}
                    </span>
                  </button>

                  {coneAngle !== null && (
                    <div className="flex items-center justify-between pt-1 border-t border-zinc-800/80">
                      <div className="flex items-center gap-1.5 text-[11px]">
                        <Compass className="w-3.5 h-3.5 text-amber-400" />
                        <span className="text-zinc-400">Apex:</span>
                        <span className="font-mono font-semibold text-zinc-100">
                          {coneAngle.toFixed(1)}°
                        </span>
                      </div>
                      <button
                        onClick={() => {
                          sceneManager?.snapSelectedPrimitiveTo60Deg();
                          interactionManager?.refreshHelpers();
                        }}
                        title="Adjust height so cone apex angle equals exactly 60°"
                        className="px-2 py-1 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 font-mono text-[10px] font-semibold rounded transition-colors"
                      >
                        Snap 60°
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* CUBE PARAMETERS */}
              {selectedPrimitiveParams.type === "box" && (
                <div className="space-y-2">
                  <div className="grid grid-cols-3 gap-1">
                    <NumField
                      label="W"
                      value={selectedPrimitiveParams.width}
                      min={0.01}
                      accentClass="text-red-400"
                      onChange={(v) => updateParam({ width: v })}
                    />
                    <NumField
                      label="H"
                      value={selectedPrimitiveParams.height}
                      min={0.01}
                      accentClass="text-emerald-400"
                      onChange={(v) => updateParam({ height: v })}
                    />
                    <NumField
                      label="D"
                      value={selectedPrimitiveParams.depth}
                      min={0.01}
                      accentClass="text-sky-400"
                      onChange={(v) => updateParam({ depth: v })}
                    />
                  </div>
                  <div className="text-[10px] font-mono uppercase text-zinc-500">
                    Grid Subdivisions
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    <NumField
                      label="SX"
                      value={selectedPrimitiveParams.widthSegments}
                      min={1}
                      max={32}
                      step={1}
                      integer
                      onChange={(v) => updateParam({ widthSegments: v })}
                    />
                    <NumField
                      label="SY"
                      value={selectedPrimitiveParams.heightSegments}
                      min={1}
                      max={32}
                      step={1}
                      integer
                      onChange={(v) => updateParam({ heightSegments: v })}
                    />
                    <NumField
                      label="SZ"
                      value={selectedPrimitiveParams.depthSegments}
                      min={1}
                      max={32}
                      step={1}
                      integer
                      onChange={(v) => updateParam({ depthSegments: v })}
                    />
                  </div>
                </div>
              )}

              {/* ICOSPHERE PARAMETERS */}
              {selectedPrimitiveParams.type === "icosphere" && (
                <div className="grid grid-cols-2 gap-1.5">
                  <NumField
                    label="Dia Ø"
                    value={selectedPrimitiveParams.diameter}
                    min={0.01}
                    step={0.05}
                    accentClass="text-orange-400"
                    onChange={(v) => updateParam({ diameter: v })}
                  />
                  <NumField
                    label="Detail"
                    value={selectedPrimitiveParams.detail}
                    min={0}
                    max={4}
                    step={1}
                    integer
                    onChange={(v) => updateParam({ detail: v })}
                  />
                </div>
              )}

              {/* PLANE PARAMETERS */}
              {selectedPrimitiveParams.type === "plane" && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-1.5">
                    <NumField
                      label="Width"
                      value={selectedPrimitiveParams.width}
                      min={0.01}
                      accentClass="text-red-400"
                      onChange={(v) => updateParam({ width: v })}
                    />
                    <NumField
                      label="Depth"
                      value={selectedPrimitiveParams.depth}
                      min={0.01}
                      accentClass="text-sky-400"
                      onChange={(v) => updateParam({ depth: v })}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <NumField
                      label="Seg X"
                      value={selectedPrimitiveParams.widthSegments}
                      min={1}
                      max={32}
                      step={1}
                      integer
                      onChange={(v) => updateParam({ widthSegments: v })}
                    />
                    <NumField
                      label="Seg Z"
                      value={selectedPrimitiveParams.depthSegments}
                      min={1}
                      max={32}
                      step={1}
                      integer
                      onChange={(v) => updateParam({ depthSegments: v })}
                    />
                  </div>
                </div>
              )}

              <p className="text-[10px] text-zinc-500 leading-tight">
                Editing vertices/edges in Edit Mode converts this primitive into
                an editable mesh.
              </p>
            </section>
          )}

        {/* MULTI-SELECT & BOOLEAN OPERATIONS (Object Mode >= 2 Selected) */}
        {mode === "OBJECT" && selectedIds.length >= 2 && (
          <section className="p-2.5 bg-zinc-900/70 border border-zinc-800 rounded space-y-2.5">
            <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Multi-Select Actions
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                onClick={() => {
                  sceneManager?.groupSelected();
                  interactionManager?.refreshHelpers();
                }}
                className="flex items-center justify-center gap-1.5 px-2 py-1.5 bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 rounded text-xs text-zinc-200"
              >
                <FolderPlus className="w-3.5 h-3.5 text-orange-400" />
                <span>Group</span>
              </button>
              <button
                onClick={() => {
                  sceneManager?.duplicateSelected();
                  interactionManager?.refreshHelpers();
                }}
                className="flex items-center justify-center gap-1.5 px-2 py-1.5 bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 rounded text-xs text-zinc-200"
              >
                <Copy className="w-3.5 h-3.5 text-sky-400" />
                <span>Duplicate</span>
              </button>
            </div>

            {/* Align Tools */}
            <div className="space-y-1">
              <div className="text-[10px] font-mono uppercase text-zinc-500">
                Align Centers
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(["x", "y", "z"] as const).map((axis) => (
                  <button
                    key={axis}
                    onClick={() => {
                      sceneManager?.alignSelected(axis, "CENTER");
                      interactionManager?.refreshHelpers();
                    }}
                    className="py-1 bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 rounded font-mono text-[11px] uppercase text-zinc-300"
                  >
                    Center {axis}
                  </button>
                ))}
              </div>
            </div>

            {/* Boolean CSG (requires exactly 2 meshes) */}
            {selectedIds.length === 2 && (
              <div className="space-y-1.5 pt-1 border-t border-zinc-800">
                <div className="text-[10px] font-mono uppercase text-zinc-500">
                  Boolean CSG (A & B)
                </div>
                <div className="grid grid-cols-3 gap-1">
                  <button
                    onClick={() => {
                      sceneManager?.applyBooleanOnSelected("SUBTRACT");
                      interactionManager?.refreshHelpers();
                    }}
                    title="Subtract second mesh from first"
                    className="flex flex-col items-center gap-1 py-1.5 bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 rounded text-[10px] text-zinc-200"
                  >
                    <Scissors className="w-3.5 h-3.5 text-rose-400" />
                    <span>Subtract</span>
                  </button>
                  <button
                    onClick={() => {
                      sceneManager?.applyBooleanOnSelected("UNION");
                      interactionManager?.refreshHelpers();
                    }}
                    title="Merge both meshes"
                    className="flex flex-col items-center gap-1 py-1.5 bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 rounded text-[10px] text-zinc-200"
                  >
                    <Combine className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Union</span>
                  </button>
                  <button
                    onClick={() => {
                      sceneManager?.applyBooleanOnSelected("INTERSECT");
                      interactionManager?.refreshHelpers();
                    }}
                    title="Keep overlapping volume"
                    className="flex flex-col items-center gap-1 py-1.5 bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 rounded text-[10px] text-zinc-200"
                  >
                    <Layers className="w-3.5 h-3.5 text-amber-400" />
                    <span>Intersect</span>
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {/* TRANSFORM & DIMENSIONS (Single Object Selected) */}
        {selectedIds.length === 1 && selectedTransform && (
          <section className="space-y-2.5">
            {/* Position */}
            <div className="space-y-1">
              <div className="text-[11px] text-zinc-400">
                Position (drag or click)
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(["X", "Y", "Z"] as const).map((label, idx) => (
                  <NumField
                    key={label}
                    label={label}
                    value={selectedTransform.position[idx]}
                    accentClass={
                      idx === 0
                        ? "text-red-400"
                        : idx === 1
                          ? "text-emerald-400"
                          : "text-sky-400"
                    }
                    onChange={(val) => {
                      const next: [number, number, number] = [
                        ...selectedTransform.position,
                      ];
                      next[idx] = val;
                      sceneManager?.updateSelectedTransform("position", next);
                      interactionManager?.refreshHelpers();
                    }}
                  />
                ))}
              </div>
            </div>

            {/* Rotation */}
            <div className="space-y-1">
              <div className="text-[11px] text-zinc-400">Rotation (deg)</div>
              <div className="grid grid-cols-3 gap-1">
                {(["X", "Y", "Z"] as const).map((label, idx) => (
                  <NumField
                    key={label}
                    label={label}
                    step={5}
                    value={selectedTransform.rotation[idx]}
                    accentClass={
                      idx === 0
                        ? "text-red-400"
                        : idx === 1
                          ? "text-emerald-400"
                          : "text-sky-400"
                    }
                    onChange={(val) => {
                      const next: [number, number, number] = [
                        ...selectedTransform.rotation,
                      ];
                      next[idx] = val;
                      sceneManager?.updateSelectedTransform("rotation", next);
                      interactionManager?.refreshHelpers();
                    }}
                  />
                ))}
              </div>
            </div>

            {/* Scale */}
            <div className="space-y-1">
              <div className="text-[11px] text-zinc-400">Scale</div>
              <div className="grid grid-cols-3 gap-1">
                {(["X", "Y", "Z"] as const).map((label, idx) => (
                  <NumField
                    key={label}
                    label={label}
                    min={0.01}
                    value={selectedTransform.scale[idx]}
                    accentClass={
                      idx === 0
                        ? "text-red-400"
                        : idx === 1
                          ? "text-emerald-400"
                          : "text-sky-400"
                    }
                    onChange={(val) => {
                      const next: [number, number, number] = [
                        ...selectedTransform.scale,
                      ];
                      next[idx] = val;
                      sceneManager?.updateSelectedTransform("scale", next);
                      interactionManager?.refreshHelpers();
                    }}
                  />
                ))}
              </div>
            </div>

            {/* Bounding Dimensions PLT (W x H x D) */}
            {selectedDimensions && (
              <div className="space-y-1">
                <div className="text-[11px] text-zinc-400">
                  Dimensions — PLT (W × H × D)
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(["W", "H", "D"] as const).map((label, idx) => (
                    <NumField
                      key={label}
                      label={label}
                      min={0.005}
                      value={selectedDimensions[idx]}
                      onChange={(val) => {
                        const next: [number, number, number] = [
                          ...selectedDimensions,
                        ];
                        next[idx] = val;
                        sceneManager?.updateSelectedDimensions(next);
                        interactionManager?.refreshHelpers();
                      }}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* Arrow Nudge Step */}
            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] text-zinc-400">Arrow Nudge</span>
              <div className="flex items-center gap-1">
                {[0.01, 0.05, 0.1].map((step) => (
                  <button
                    key={step}
                    onClick={() => setNudgeStep(step)}
                    className={`px-2 py-0.5 rounded font-mono text-[11px] transition-colors ${
                      nudgeStep === step
                        ? "bg-orange-500 text-zinc-950 font-semibold"
                        : "bg-zinc-900 text-zinc-400 hover:text-zinc-200 border border-zinc-800"
                    }`}
                  >
                    {step}
                  </button>
                ))}
              </div>
            </div>

            {/* Object Quick Actions (Pivot / Duplicate / Ungroup / Delete) */}
            {mode === "OBJECT" && (
              <div className="grid grid-cols-2 gap-1.5 pt-1">
                <button
                  onClick={() => setPivotMode(!pivotMode)}
                  className={`flex items-center justify-center gap-1.5 px-2 py-1.5 rounded border text-xs transition-colors ${
                    pivotMode
                      ? "bg-orange-500/20 border-orange-500/50 text-orange-300"
                      : "bg-zinc-900 hover:bg-zinc-800 border-zinc-800 text-zinc-300"
                  }`}
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  <span>{pivotMode ? "Done Pivot" : "Edit Pivot"}</span>
                </button>
                <button
                  onClick={() => {
                    sceneManager?.duplicateSelected();
                    interactionManager?.refreshHelpers();
                  }}
                  className="flex items-center justify-center gap-1.5 px-2 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 rounded text-xs text-zinc-300"
                >
                  <Copy className="w-3.5 h-3.5 text-sky-400" />
                  <span>Duplicate</span>
                </button>
                <button
                  onClick={() => {
                    sceneManager?.ungroupSelected();
                    interactionManager?.refreshHelpers();
                  }}
                  className="flex items-center justify-center gap-1.5 px-2 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 rounded text-xs text-zinc-300"
                >
                  <Ungroup className="w-3.5 h-3.5 text-amber-400" />
                  <span>Ungroup</span>
                </button>
                <button
                  onClick={() => {
                    sceneManager?.deleteSelected();
                    interactionManager?.refreshHelpers();
                  }}
                  className="flex items-center justify-center gap-1.5 px-2 py-1.5 bg-zinc-900 hover:bg-rose-950/60 border border-zinc-800 hover:border-rose-800/60 rounded text-xs text-rose-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              </div>
            )}
          </section>
        )}

        {/* BOX MODELING TOOLS (Edit Mode) */}
        {mode === "EDIT" && selectedIds.length === 1 && (
          <section className="pt-3 border-t border-zinc-800 space-y-2.5">
            <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Box Modeling Tools
            </div>

            {/* Vertex / Edge / Face Selector */}
            <div className="grid grid-cols-3 gap-1 bg-zinc-900 p-1 rounded border border-zinc-800">
              {(
                [
                  { id: "VERTEX", label: "Vertex (1)" },
                  { id: "EDGE", label: "Edge (2)" },
                  { id: "FACE", label: "Face (3)" },
                ] as { id: EditSubMode; label: string }[]
              ).map((sub) => (
                <button
                  key={sub.id}
                  onClick={() => setEditSubMode(sub.id)}
                  className={`py-1 rounded-xs text-[11px] font-medium transition-colors ${
                    editSubMode === sub.id
                      ? "bg-orange-500 text-zinc-950 font-semibold"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {sub.label}
                </button>
              ))}
            </div>

            {/* Mirror X, X-Ray, Proportional Editing Toggles */}
            <div className="space-y-1.5">
              <button
                onClick={() => setMirrorX(!mirrorX)}
                className="w-full flex items-center justify-between px-2.5 py-1.5 bg-zinc-900 hover:bg-zinc-800/80 border border-zinc-800 rounded text-xs text-zinc-200"
              >
                <span className="flex items-center gap-2">
                  <FlipHorizontal2 className="w-3.5 h-3.5 text-sky-400" />
                  True Mirror X
                </span>
                <span
                  className={`font-mono text-[10px] font-semibold ${
                    mirrorX ? "text-orange-400" : "text-zinc-500"
                  }`}
                >
                  {mirrorX ? "ON" : "OFF"}
                </span>
              </button>

              <button
                onClick={() => setXrayVertices(!xrayVertices)}
                className="w-full flex items-center justify-between px-2.5 py-1.5 bg-zinc-900 hover:bg-zinc-800/80 border border-zinc-800 rounded text-xs text-zinc-200"
              >
                <span className="flex items-center gap-2">
                  <Eye className="w-3.5 h-3.5 text-amber-400" />
                  X-Ray Handles
                </span>
                <span
                  className={`font-mono text-[10px] font-semibold ${
                    xrayVertices ? "text-orange-400" : "text-zinc-500"
                  }`}
                >
                  {xrayVertices ? "ON" : "OFF"}
                </span>
              </button>

              <button
                onClick={() => setProportionalEnabled(!proportionalEnabled)}
                className="w-full flex items-center justify-between px-2.5 py-1.5 bg-zinc-900 hover:bg-zinc-800/80 border border-zinc-800 rounded text-xs text-zinc-200"
              >
                <span className="flex items-center gap-2">
                  <Crosshair className="w-3.5 h-3.5 text-orange-400" />
                  Proportional (O)
                </span>
                <span
                  className={`font-mono text-[10px] font-semibold ${
                    proportionalEnabled ? "text-orange-400" : "text-zinc-500"
                  }`}
                >
                  {proportionalEnabled ? "ON" : "OFF"}
                </span>
              </button>

              {proportionalEnabled && (
                <div className="p-2 bg-zinc-900/60 border border-zinc-800 rounded space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-zinc-400">Radius (Alt+Scroll)</span>
                    <span className="font-mono text-zinc-200">
                      {proportionalRadius.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.05}
                    max={3}
                    step={0.05}
                    value={proportionalRadius}
                    onChange={(e) =>
                      setProportionalRadius(parseFloat(e.target.value))
                    }
                    className="w-full accent-orange-500 h-1 bg-zinc-800 rounded"
                  />
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      ["SMOOTH", "LINEAR", "SHARP"] as ProportionalFalloff[]
                    ).map((f) => (
                      <button
                        key={f}
                        onClick={() => setProportionalFalloff(f)}
                        className={`py-1 rounded font-mono text-[10px] ${
                          proportionalFalloff === f
                            ? "bg-orange-500 text-zinc-950 font-semibold"
                            : "bg-zinc-950 text-zinc-400 border border-zinc-800"
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Loop Cut (Quad Grid) */}
            <div className="space-y-1">
              <div className="text-[11px] text-zinc-400">
                Loop Cut (Quad Grid)
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(["x", "y", "z"] as const).map((axis) => (
                  <button
                    key={axis}
                    onClick={() =>
                      interactionManager?.sliceSelectedMeshAxis(axis)
                    }
                    className="py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 rounded font-mono text-[11px] text-zinc-200"
                  >
                    + Cut {axis.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>

            {/* Extrude Selected Face */}
            <div className="space-y-1">
              <div className="text-[11px] text-zinc-400">
                Extrude Selected Face
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <NumField
                  label="Dist"
                  value={extrudeDist}
                  step={0.05}
                  onChange={setExtrudeDist}
                />
                <button
                  onClick={() =>
                    interactionManager?.extrudeSelectedFaces(extrudeDist)
                  }
                  className="flex items-center justify-center gap-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 rounded text-xs text-zinc-200"
                >
                  <PlusSquare className="w-3.5 h-3.5 text-orange-400" />
                  <span>Extrude</span>
                </button>
              </div>
            </div>

            {/* Subdivide (1 -> 4) */}
            <div className="space-y-1">
              <div className="text-[11px] text-zinc-400">Subdivide (1→4)</div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={() => interactionManager?.subdivideSelectedMesh()}
                  className="flex items-center justify-center gap-1.5 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 rounded text-xs text-zinc-200"
                >
                  <MinusSquare className="w-3.5 h-3.5 text-sky-400" />
                  <span>Flat</span>
                </button>
                <button
                  onClick={() =>
                    interactionManager?.smoothSubdivideSelectedMesh()
                  }
                  className="flex items-center justify-center gap-1.5 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 rounded text-xs text-zinc-200"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                  <span>Smooth</span>
                </button>
              </div>
            </div>
          </section>
        )}

        {/* VERTEX / FACE PAINT TOOLS (Paint Mode) */}
        {mode === "PAINT" && (
          <section className="pt-3 border-t border-zinc-800 space-y-2.5">
            <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Vertex Paint Palette
            </div>

            <div className="grid grid-cols-2 gap-1 bg-zinc-900 p-1 rounded border border-zinc-800">
              {(
                [
                  { id: "FACE", label: "Face Brush" },
                  { id: "OBJECT", label: "Whole Object" },
                ] as { id: PaintSubMode; label: string }[]
              ).map((sub) => (
                <button
                  key={sub.id}
                  onClick={() => setPaintSubMode(sub.id)}
                  className={`py-1 rounded-xs text-[11px] font-medium transition-colors ${
                    paintSubMode === sub.id
                      ? "bg-orange-500 text-zinc-950 font-semibold"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {sub.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <input
                type="color"
                value={activeColor}
                onChange={(e) => setActiveColor(e.target.value)}
                className="w-9 h-8 bg-zinc-900 border border-zinc-800 rounded cursor-pointer"
              />
              <input
                type="text"
                value={activeColor}
                onChange={(e) => setActiveColor(e.target.value)}
                className="flex-1 bg-zinc-900 border border-zinc-800 rounded px-2 py-1.5 font-mono text-xs text-zinc-100 uppercase"
              />
            </div>

            <div className="grid grid-cols-8 gap-1">
              {SWATCH_COLORS.map((hex) => (
                <button
                  key={hex}
                  onClick={() => setActiveColor(hex)}
                  style={{ backgroundColor: hex }}
                  className={`h-5 rounded-xs border transition-transform ${
                    activeColor.toLowerCase() === hex.toLowerCase()
                      ? "border-white scale-110"
                      : "border-zinc-700 hover:scale-105"
                  }`}
                />
              ))}
            </div>

            {selectedId && (
              <button
                onClick={handleFillObjectColor}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 rounded text-xs text-zinc-200"
              >
                <PaintBucket className="w-3.5 h-3.5 text-orange-400" />
                <span>Fill Selected Mesh</span>
              </button>
            )}
          </section>
        )}

        {/* REFERENCE BLUEPRINTS (Front XY & Side YZ) */}
        <section className="pt-3 border-t border-zinc-800 space-y-2">
          <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
            Reference Blueprints
          </div>

          {(
            [
              {
                slot: "front" as const,
                label: "Front (XY)",
                ref: frontFileRef,
              },
              { slot: "side" as const, label: "Side (YZ)", ref: sideFileRef },
            ] as const
          ).map(({ slot, label, ref }) => {
            const cfg = referencePlanes[slot];
            return (
              <div
                key={slot}
                className="p-2 bg-zinc-900/70 border border-zinc-800 rounded space-y-2"
              >
                <input
                  ref={ref}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    handleRefUpload(slot, e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                <div className="flex items-center justify-between">
                  <span className="text-xs text-zinc-300">{label}</span>
                  <div className="flex items-center gap-1">
                    {cfg.imageUrl && (
                      <>
                        <button
                          onClick={() => {
                            updateReferencePlane(slot, {
                              visible: !cfg.visible,
                            });
                            sceneManager?.syncReferencePlanes();
                          }}
                          title="Toggle Blueprint Visibility"
                          className="p-1 bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 rounded text-zinc-300"
                        >
                          {cfg.visible ? (
                            <Eye className="w-3 h-3" />
                          ) : (
                            <EyeOff className="w-3 h-3 text-zinc-500" />
                          )}
                        </button>
                        <button
                          onClick={() =>
                            sceneManager?.clearReferenceImage(slot)
                          }
                          title="Remove Blueprint"
                          className="p-1 bg-zinc-950 hover:bg-rose-950 border border-zinc-800 rounded text-rose-400"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </>
                    )}
                    <button
                      onClick={() => ref.current?.click()}
                      className="flex items-center gap-1 px-2 py-1 bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 rounded text-[11px] text-zinc-200"
                    >
                      <ImagePlus className="w-3 h-3 text-orange-400" />
                      <span>Load</span>
                    </button>
                  </div>
                </div>

                {cfg.imageUrl && (
                  <div className="space-y-1.5 pt-1 border-t border-zinc-800/70">
                    <div className="flex items-center justify-between text-[10px] text-zinc-400">
                      <span>Opacity</span>
                      <span className="font-mono">
                        {Math.round(cfg.opacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={1}
                      step={0.05}
                      value={cfg.opacity}
                      onChange={(e) => {
                        updateReferencePlane(slot, {
                          opacity: parseFloat(e.target.value),
                        });
                        sceneManager?.syncReferencePlanes();
                      }}
                      className="w-full accent-orange-500 h-1 bg-zinc-800 rounded"
                    />
                    <div className="grid grid-cols-3 gap-1">
                      <NumField
                        label="Scl"
                        min={0.1}
                        step={0.1}
                        value={cfg.scale}
                        onChange={(v) => {
                          updateReferencePlane(slot, { scale: v });
                          sceneManager?.syncReferencePlanes();
                        }}
                      />
                      <NumField
                        label="X"
                        step={0.1}
                        value={cfg.offsetX}
                        onChange={(v) => {
                          updateReferencePlane(slot, { offsetX: v });
                          sceneManager?.syncReferencePlanes();
                        }}
                      />
                      <NumField
                        label="Y"
                        step={0.1}
                        value={cfg.offsetY}
                        onChange={(v) => {
                          updateReferencePlane(slot, { offsetY: v });
                          sceneManager?.syncReferencePlanes();
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      </div>
    </aside>
  );
}

export default Inspector;
