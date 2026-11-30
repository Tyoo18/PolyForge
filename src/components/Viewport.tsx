import { useEffect, useRef } from 'react';
import { SceneManager } from '../engine/SceneManager';
import { InteractionManager } from '../engine/InteractionManager';

interface ViewportProps {
  onEngineReady: (sceneManager: SceneManager, interactionManager: InteractionManager) => void;
}

export function Viewport({ onEngineReady }: ViewportProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const sceneManager = new SceneManager(container);
    const interactionManager = new InteractionManager(sceneManager);

    sceneManager.setOnTransformEnd(() => {
      interactionManager.refreshHelpers();
    });

    // Spawn starter cube so the viewport and undo stack have an initial baseline
    sceneManager.addPrimitive('box');
    interactionManager.refreshHelpers();

    onEngineReady(sceneManager, interactionManager);

    return () => {
      interactionManager.dispose();
      sceneManager.dispose();
    };
  }, [onEngineReady]);

  return (
    <div className="relative flex-1 h-full bg-[#141417] overflow-hidden">
      <div ref={containerRef} className="w-full h-full" />

      {/* Viewport Shortcut Hints */}
      <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap gap-2 text-[11px] font-mono text-zinc-400 bg-zinc-950/85 border border-zinc-800 px-2.5 py-1.5 rounded">
        <span>LMB: Select</span>
        <span className="text-zinc-600">|</span>
        <span>Shift+Click: Select Group</span>
        <span className="text-zinc-600">|</span>
        <span>RMB: Orbit</span>
        <span className="text-zinc-600">|</span>
        <span>MMB: Pan</span>
        <span className="text-zinc-600">|</span>
        <span>Tab: Object/Edit</span>
      </div>
    </div>
  );
}