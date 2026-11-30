import { useEffect, useRef, useState } from "react";
import { SceneManager } from "../engine/SceneManager";
import { InteractionManager } from "../engine/InteractionManager";
import { useEditorStore } from "../store/useEditorStore";

interface ViewportProps {
  onEngineReady: (
    sceneManager: SceneManager,
    interactionManager: InteractionManager,
  ) => void;
}

interface MarqueeRect {
  startX: number;
  startY: number;
  currX: number;
  currY: number;
}

export function Viewport({ onEngineReady }: ViewportProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const smRef = useRef<SceneManager | null>(null);
  const imRef = useRef<InteractionManager | null>(null);
  const [marquee, setMarquee] = useState<MarqueeRect | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const sceneManager = new SceneManager(container);
    const interactionManager = new InteractionManager(sceneManager);
    smRef.current = sceneManager;
    imRef.current = interactionManager;

    sceneManager.setOnTransformEnd(() => {
      interactionManager.refreshHelpers();
    });

    sceneManager.addPrimitive("box");
    interactionManager.refreshHelpers();

    onEngineReady(sceneManager, interactionManager);

    return () => {
      interactionManager.dispose();
      sceneManager.dispose();
    };
  }, [onEngineReady]);

  // Shift + LMB Drag triggers 2D Marquee Box Select in Object Mode
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !e.shiftKey) return;
    if (useEditorStore.getState().mode !== "OBJECT") return;
    if (smRef.current?.transformControls.dragging) return;

    if (smRef.current) {
      smRef.current.orbitControls.enabled = false;
    }

    const startX = e.clientX;
    const startY = e.clientY;
    setMarquee({ startX, startY, currX: startX, currY: startY });

    const onWindowMove = (moveEvent: PointerEvent) => {
      setMarquee({
        startX,
        startY,
        currX: moveEvent.clientX,
        currY: moveEvent.clientY,
      });
    };

    const onWindowUp = (upEvent: PointerEvent) => {
      window.removeEventListener("pointermove", onWindowMove);
      window.removeEventListener("pointerup", onWindowUp);

      if (smRef.current) {
        smRef.current.orbitControls.enabled = true;
      }

      const dist = Math.hypot(
        upEvent.clientX - startX,
        upEvent.clientY - startY,
      );
      if (dist > 5 && imRef.current) {
        imRef.current.boxSelect(
          startX,
          startY,
          upEvent.clientX,
          upEvent.clientY,
          upEvent.ctrlKey || upEvent.metaKey,
        );
      }
      setMarquee(null);
    };

    window.addEventListener("pointermove", onWindowMove);
    window.addEventListener("pointerup", onWindowUp);
  };

  return (
    <div
      onPointerDown={handlePointerDown}
      className="relative flex-1 h-full bg-[#141417] overflow-hidden"
    >
      <div ref={containerRef} className="w-full h-full" />

      {/* Marquee Box Select Overlay */}
      {marquee && (
        <div
          style={{
            position: "fixed",
            left: Math.min(marquee.startX, marquee.currX),
            top: Math.min(marquee.startY, marquee.currY),
            width: Math.abs(marquee.currX - marquee.startX),
            height: Math.abs(marquee.currY - marquee.startY),
          }}
          className="pointer-events-none z-40 border border-orange-500 bg-orange-500/15"
        />
      )}

      {/* Viewport Shortcut Hints */}
      <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap gap-2 text-[11px] font-mono text-zinc-400 bg-zinc-950/85 border border-zinc-800 px-2.5 py-1.5 rounded">
        <span>Ctrl+Click / Shift+Drag: Multi-Select</span>
        <span className="text-zinc-600">|</span>
        <span>Ctrl+G: Group</span>
        <span className="text-zinc-600">|</span>
        <span>Ctrl+Backspace: Ungroup</span>
        <span className="text-zinc-600">|</span>
        <span>Ctrl+D: Duplicate</span>
        <span className="text-zinc-600">|</span>
        <span>Tab: Object/Edit</span>
      </div>
    </div>
  );
}
