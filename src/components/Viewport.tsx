import { useEffect, useRef, useState } from "react";
import { SceneManager } from "../engine/SceneManager";
import { InteractionManager } from "../engine/InteractionManager";
import { useEditorStore } from "../store/useEditorStore";
import type { CameraViewPreset } from "../types/editor";

interface ViewportProps {
  onEngineReady: (sm: SceneManager, im: InteractionManager) => void;
}

interface SelectionBoxRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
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

  const [selectionBox, setSelectionBox] = useState<SelectionBoxRect | null>(
    null,
  );
  const boxDragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    additive: boolean;
  }>({ active: false, startX: 0, startY: 0, additive: false });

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

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !e.shiftKey) return;
    if (smRef.current?.transformControls.dragging) return;

    boxDragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      additive: true,
    };

    if (smRef.current) {
      smRef.current.orbitControls.enabled = false;
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!boxDragRef.current.active) return;
    const { startX, startY } = boxDragRef.current;
    if (Math.hypot(e.clientX - startX, e.clientY - startY) > 5) {
      setSelectionBox({
        x1: startX,
        y1: startY,
        x2: e.clientX,
        y2: e.clientY,
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!boxDragRef.current.active) return;
    const { startX, startY, additive } = boxDragRef.current;
    boxDragRef.current.active = false;
    setSelectionBox(null);

    if (smRef.current) {
      smRef.current.orbitControls.enabled = true;
    }

    if (Math.hypot(e.clientX - startX, e.clientY - startY) > 5) {
      imRef.current?.boxSelect(startX, startY, e.clientX, e.clientY, additive);
    }
  };

  const boxStyle = selectionBox
    ? {
        left: Math.min(selectionBox.x1, selectionBox.x2),
        top: Math.min(selectionBox.y1, selectionBox.y2),
        width: Math.abs(selectionBox.x2 - selectionBox.x1),
        height: Math.abs(selectionBox.y2 - selectionBox.y1),
      }
    : undefined;

  return (
    <div
      onPointerDownCapture={handlePointerDown}
      onPointerMoveCapture={handlePointerMove}
      onPointerUpCapture={handlePointerUp}
      className="relative flex-1 h-full bg-zinc-900 overflow-hidden select-none"
    >
      <div ref={containerRef} className="w-full h-full" />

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

      {/* Marquee Selection Rectangle (Shift + Drag) */}
      {selectionBox && boxStyle && (
        <div
          style={boxStyle}
          className="pointer-events-none fixed border border-dashed border-orange-400 bg-orange-500/15 z-50"
        />
      )}

      {/* Viewport Shortcut Hints */}
      <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap gap-2 text-[11px] font-mono text-zinc-400 bg-zinc-950/85 border border-zinc-800 px-2.5 py-1.5 rounded">
        <span>Shift+Click/Drag: Multi-Select</span>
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
