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
    selectedIds,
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
    selectedIds,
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

      const key = e.key.toLowerCase();
      const isMod = e.ctrlKey || e.metaKey;

      // Undo / Redo
      if (isMod && key === "z") {
        e.preventDefault();
        if (e.shiftKey) {
          sceneManager?.redo();
        } else {
          sceneManager?.undo();
        }
        interactionManager?.refreshHelpers();
        return;
      }
      if (isMod && key === "y") {
        e.preventDefault();
        sceneManager?.redo();
        interactionManager?.refreshHelpers();
        return;
      }

      // Duplicate Selected (Ctrl+D)
      if (isMod && key === "d") {
        e.preventDefault();
        sceneManager?.duplicateSelected();
        interactionManager?.refreshHelpers();
        return;
      }

      // Ungroup Selected (Ctrl+Backspace or Ctrl+Shift+G)
      if (isMod && (e.key === "Backspace" || (e.shiftKey && key === "g"))) {
        e.preventDefault();
        sceneManager?.ungroupSelected();
        interactionManager?.refreshHelpers();
        return;
      }

      // Group Selected (Ctrl+G)
      if (isMod && !e.shiftKey && key === "g") {
        e.preventDefault();
        sceneManager?.groupSelected();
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
      if (!isMod) {
        if (key === "g") setTransformMode("translate");
        if (key === "r") setTransformMode("rotate");
        if (key === "s") setTransformMode("scale");
      }

      // Delete selected nodes in Object mode (only when Ctrl/Cmd is NOT held)
      if (
        !isMod &&
        (e.key === "Delete" || e.key === "Backspace") &&
        mode === "OBJECT" &&
        selectedIds.length > 0
      ) {
        sceneManager?.deleteSelected();
        interactionManager?.refreshHelpers();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    mode,
    selectedIds,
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
