import { useState, useEffect, useCallback } from "react";
import { SceneManager } from "./engine/SceneManager";
import { InteractionManager } from "./engine/InteractionManager";
import { useEditorStore } from "./store/useEditorStore";
import { Viewport } from "./components/Viewport";
import { Toolbar } from "./components/Toolbar";
import { Outliner } from "./components/Outliner";
import { Inspector } from "./components/Inspector";
import { ExportModal } from "./components/ExportModal";

export function App() {
  const [sceneManager, setSceneManager] = useState<SceneManager | null>(null);
  const [interactionManager, setInteractionManager] =
    useState<InteractionManager | null>(null);
  const [exportOpen, setExportOpen] = useState(false);

  const {
    mode,
    editSubMode,
    transformMode,
    snapEnabled,
    snapSize,
    pivotMode,
    selectedId,
    setMode,
    setTransformMode,
  } = useEditorStore();

  const handleEngineReady = useCallback(
    (sm: SceneManager, im: InteractionManager) => {
      setSceneManager(sm);
      setInteractionManager(im);
    },
    [],
  );

  // Sync store state changes into Three.js helpers and gizmos
  useEffect(() => {
    if (!sceneManager || !interactionManager) return;
    sceneManager.setTransformGizmoMode(transformMode);
    interactionManager.refreshHelpers();
  }, [
    mode,
    editSubMode,
    transformMode,
    pivotMode,
    selectedId,
    sceneManager,
    interactionManager,
  ]);

  useEffect(() => {
    if (!sceneManager) return;
    sceneManager.applySnapSettings();
  }, [snapEnabled, snapSize, sceneManager]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }

      // Undo / Redo
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) {
          sceneManager?.redo();
        } else {
          sceneManager?.undo();
        }
        interactionManager?.refreshHelpers();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        sceneManager?.redo();
        interactionManager?.refreshHelpers();
        return;
      }

      // Toggle Object / Edit mode
      if (e.key === "Tab") {
        e.preventDefault();
        setMode(mode === "EDIT" ? "OBJECT" : "EDIT");
        return;
      }

      // Transform gizmo hotkeys
      const key = e.key.toLowerCase();
      if (key === "g") setTransformMode("translate");
      if (key === "r") setTransformMode("rotate");
      if (key === "s" && !e.ctrlKey && !e.metaKey) setTransformMode("scale");

      // Delete selected node in Object mode
      if (
        (e.key === "Delete" || e.key === "Backspace") &&
        mode === "OBJECT" &&
        selectedId
      ) {
        sceneManager?.deleteNode(selectedId);
        interactionManager?.refreshHelpers();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    mode,
    selectedId,
    sceneManager,
    interactionManager,
    setMode,
    setTransformMode,
  ]);

  return (
    <div className="w-screen h-screen flex flex-col bg-zinc-950 text-zinc-200 overflow-hidden">
      <Toolbar
        sceneManager={sceneManager}
        interactionManager={interactionManager}
        onOpenExport={() => setExportOpen(true)}
      />

      <main className="flex-1 flex min-h-0 overflow-hidden">
        <Outliner
          sceneManager={sceneManager}
          interactionManager={interactionManager}
        />

        <Viewport onEngineReady={handleEngineReady} />

        <Inspector
          sceneManager={sceneManager}
          interactionManager={interactionManager}
        />
      </main>

      <ExportModal
        isOpen={exportOpen}
        onClose={() => setExportOpen(false)}
        sceneManager={sceneManager}
      />
    </div>
  );
}

export default App;
