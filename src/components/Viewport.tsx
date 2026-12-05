import { useEffect, useRef } from "react";
import { SceneManager } from "../engine/SceneManager";
import { InteractionManager } from "../engine/InteractionManager";
import { useEditorStore } from "../store/useEditorStore";
import type { CameraViewPreset } from "../types/editor";

interface ViewportProps {
  onEngineReady: (sm: SceneManager, im: InteractionManager) => void;
}

const VIEW_PRESETS: { id: CameraViewPreset; label: string; hint: string }[] = [
  { id: "PERSP", label: "Persp", hint: "Perspective 3D View (0)" },
  { id: "FRONT", label: "Front", hint: "Orthographic Front View (Numpad 1)" },
  { id: "SIDE", label: "Side", hint: "Orthographic Side View (Numpad 3)" },
  { id: "TOP", label: "Top", hint: "Orthographic Top View (Numpad 7)" },
];

export function Viewport({ onEngineReady }: ViewportProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const smRef = useRef<SceneManager | null>(null);
  const imRef = useRef<InteractionManager | null>(null);
  const cameraView = useEditorStore((s) => s.cameraView);
  const mode = useEditorStore((s) => s.mode);
  const editMeasurement = useEditorStore((s) => s.editMeasurement);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const sm = new SceneManager(container);
    const im = new InteractionManager(sm);
    smRef.current = sm;
    imRef.current = im;

    sm.addPrimitive("box");
    onEngineReady(sm, im);

    return () => {
      im.dispose();
      sm.dispose();
      smRef.current = null;
      imRef.current = null;
    };
  }, [onEngineReady]);

  return (
    <div className="relative flex-1 h-full bg-zinc-900 overflow-hidden select-none">
      <div ref={containerRef} className="w-full h-full" />

      {/* Live Angle & Length Measurement HUD (Top-Left in Edit Mode) */}
      {mode === "EDIT" && editMeasurement && (
        <div className="pointer-events-none absolute top-3 left-3 bg-zinc-950/90 border border-orange-500/60 px-3 py-1.5 rounded z-20 font-mono">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 bg-orange-500/20 text-orange-300 rounded-xs font-semibold">
              {editMeasurement.label}
            </span>
            <span className="text-zinc-100 font-semibold">
              {editMeasurement.value}
            </span>
          </div>
          {editMeasurement.subtext && (
            <div className="text-[10px] text-zinc-400 mt-0.5">
              {editMeasurement.subtext}
            </div>
          )}
        </div>
      )}

      {/* Camera View Presets HUD (Top-Right) */}
      <div className="absolute top-3 right-3 flex items-center gap-1 bg-zinc-950/90 border border-zinc-800 p-1 rounded z-20">
        {VIEW_PRESETS.map((preset) => (
          <button
            key={preset.id}
            onClick={() => smRef.current?.setCameraView(preset.id)}
            title={preset.hint}
            className={`px-2 py-1 text-[11px] font-mono rounded-xs transition-colors ${
              cameraView === preset.id
                ? "bg-orange-500 text-zinc-950 font-semibold"
                : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900"
            }`}
          >
            {preset.label}
          </button>
        ))}
      </div>

      {/* Viewport Shortcut Hints */}
      <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap gap-2 text-[11px] font-mono text-zinc-400 bg-zinc-950/85 border border-zinc-800 px-2.5 py-1.5 rounded">
        <span>Shift+Click/Drag: Multi-Select</span>
        <span className="text-zinc-600">|</span>
        <span>O: Proportional</span>
        <span className="text-zinc-600">|</span>
        <span>Arrows / Ctrl+↑↓: Nudge</span>
        <span className="text-zinc-600">|</span>
        <span>G/R/S: Move/Rotate/Scale</span>
        <span className="text-zinc-600">|</span>
        <span>Tab: Object/Edit</span>
      </div>
    </div>
  );
}

export default Viewport;
