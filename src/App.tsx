import { useState, useEffect, useCallback, useRef } from "react";
import { SceneManager } from "./engine/SceneManager";
import { InteractionManager } from "./engine/InteractionManager";
import { ProjectStorage } from "./engine/ProjectStorage";
import { useEditorStore } from "./store/useEditorStore";
import { Viewport } from "./components/Viewport";
import { Toolbar } from "./components/Toolbar";
import { Outliner } from "./components/Outliner";
import { Inspector } from "./components/Inspector";
import { ExportModal } from "./components/ExportModal";
import { ProjectsModal } from "./components/ProjectsModal";

export function App() {
  const [sceneManager, setSceneManager] = useState<SceneManager | null>(null);
  const [interactionManager, setInteractionManager] =
    useState<InteractionManager | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [projectsOpen, setProjectsOpen] = useState(false);

  const hydratedRef = useRef(false);

  const {
    projectId,
    projectName,
    nodes,
    mode,
    editSubMode,
    transformMode,
    snapEnabled,
    snapSize,
    mirrorX,
    xrayVertices,
    proportionalEnabled,
    proportionalRadius,
    proportionalFalloff,
    nudgeStep,
    pivotMode,
    selectedId,
    selectedIds,
    setProjectInfo,
    setLastSavedAt,
    setMode,
    setEditSubMode,
    setTransformMode,
    setProportionalEnabled,
    setProportionalRadius,
  } = useEditorStore();

  const handleEngineReady = useCallback(
    async (sm: SceneManager, im: InteractionManager) => {
      setSceneManager(sm);
      setInteractionManager(im);

      try {
        const savedList = await ProjectStorage.listProjects();
        if (savedList.length > 0) {
          const latest = savedList[0];
          sm.loadSerializedScene(latest.nodes, true);
          setProjectInfo(latest.id, latest.name, latest.updatedAt);
          im.refreshHelpers();
        }
      } catch {
        // Fallback to default starter cube if IndexedDB is unavailable
      } finally {
        hydratedRef.current = true;
      }
    },
    [setProjectInfo],
  );

  // Debounced Auto-Save to IndexedDB whenever scene tree or project name changes
  useEffect(() => {
    if (!sceneManager || !hydratedRef.current) return;

    const timer = window.setTimeout(async () => {
      try {
        const saved = await ProjectStorage.saveProject(
          projectId,
          projectName,
          sceneManager.getSerializedScene(),
        );
        setLastSavedAt(saved.updatedAt);
      } catch {
        // Ignore silent background save errors
      }
    }, 1500);

    return () => window.clearTimeout(timer);
  }, [nodes, projectId, projectName, sceneManager, setLastSavedAt]);

  // Sync store state changes into Three.js helpers and gizmos
  useEffect(() => {
    if (!sceneManager || !interactionManager) return;
    sceneManager.setTransformGizmoMode(transformMode);
    interactionManager.refreshHelpers();
  }, [
    mode,
    editSubMode,
    transformMode,
    mirrorX,
    xrayVertices,
    proportionalEnabled,
    proportionalRadius,
    proportionalFalloff,
    pivotMode,
    selectedId,
    selectedIds,
    sceneManager,
    interactionManager,
  ]);

  // Re-apply snap settings when toggling snap, changing grid size, or switching Object/Edit mode
  useEffect(() => {
    if (!sceneManager) return;
    sceneManager.applySnapSettings();
  }, [mode, snapEnabled, snapSize, sceneManager]);

  // Alt + Scroll adjusts Proportional Editing radius without zooming the camera
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      if (!e.altKey || mode !== "EDIT" || !proportionalEnabled) return;
      e.preventDefault();
      e.stopPropagation();
      const step = e.shiftKey ? 0.01 : 0.05;
      const delta = e.deltaY < 0 ? step : -step;
      setProportionalRadius(proportionalRadius + delta);
      interactionManager?.refreshHelpers();
    };

    window.addEventListener("wheel", onWheel, {
      capture: true,
      passive: false,
    });
    return () =>
      window.removeEventListener("wheel", onWheel, { capture: true });
  }, [
    mode,
    proportionalEnabled,
    proportionalRadius,
    setProportionalRadius,
    interactionManager,
  ]);

  // Auto-hide 3D gizmo while holding Shift so clicks/drags never collide with gizmo arrows
  useEffect(() => {
    const onShiftToggle = (e: KeyboardEvent) => {
      if (e.key === "Shift") {
        interactionManager?.setShiftHideGizmo(e.type === "keydown");
      }
    };
    const onWindowBlur = () => {
      interactionManager?.setShiftHideGizmo(false);
    };

    window.addEventListener("keydown", onShiftToggle);
    window.addEventListener("keyup", onShiftToggle);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      window.removeEventListener("keydown", onShiftToggle);
      window.removeEventListener("keyup", onShiftToggle);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, [interactionManager]);

  // Global keyboard shortcuts & Arrow Key Nudge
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

      // Save Now (Ctrl+S)
      if (isMod && key === "s") {
        e.preventDefault();
        if (sceneManager) {
          ProjectStorage.saveProject(
            projectId,
            projectName,
            sceneManager.getSerializedScene(),
          ).then((saved) => setLastSavedAt(saved.updatedAt));
        }
        return;
      }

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

      // Toggle Proportional Editing in Edit Mode (O)
      if (!isMod && mode === "EDIT" && key === "o") {
        e.preventDefault();
        setProportionalEnabled(!proportionalEnabled);
        return;
      }

      // Camera View Presets (Numpad 0/1/3/7, or 0 in any mode, and 1/3/7 outside Edit mode)
      if (!isMod) {
        if (e.code === "Numpad0" || key === "0") {
          sceneManager?.setCameraView("PERSP");
          return;
        }
        if (e.code === "Numpad1" || (mode !== "EDIT" && key === "1")) {
          sceneManager?.setCameraView("FRONT");
          return;
        }
        if (e.code === "Numpad3" || (mode !== "EDIT" && key === "3")) {
          sceneManager?.setCameraView("SIDE");
          return;
        }
        if (e.code === "Numpad7" || (mode !== "EDIT" && key === "7")) {
          sceneManager?.setCameraView("TOP");
          return;
        }
      }

      // Edit Sub-Mode Hotkeys (1: Vertex, 2: Edge, 3: Face)
      if (!isMod && mode === "EDIT") {
        if (key === "1") {
          setEditSubMode("VERTEX");
          return;
        }
        if (key === "2") {
          setEditSubMode("EDGE");
          return;
        }
        if (key === "3") {
          setEditSubMode("FACE");
          return;
        }
      }

      // Arrow Key Nudge (Left/Right = X, Up/Down = Y, Ctrl+Up/Down = Z, Shift = Fine Step)
      if (
        e.key === "ArrowLeft" ||
        e.key === "ArrowRight" ||
        e.key === "ArrowUp" ||
        e.key === "ArrowDown"
      ) {
        const step = e.shiftKey ? nudgeStep * 0.2 : nudgeStep;
        let dx = 0;
        let dy = 0;
        let dz = 0;

        if (e.key === "ArrowLeft") dx = -step;
        if (e.key === "ArrowRight") dx = step;
        if (e.key === "ArrowUp") {
          if (isMod) dz = -step;
          else dy = step;
        }
        if (e.key === "ArrowDown") {
          if (isMod) dz = step;
          else dy = -step;
        }

        const moved = interactionManager?.nudgeSelection(dx, dy, dz);
        if (moved) {
          e.preventDefault();
          return;
        }
      }

      // Transform gizmo hotkeys
      if (!isMod) {
        if (key === "g") setTransformMode("translate");
        if (key === "r") setTransformMode("rotate");
        if (key === "s") setTransformMode("scale");
      }

      // Delete selected nodes in Object mode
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
    projectId,
    projectName,
    mode,
    proportionalEnabled,
    nudgeStep,
    selectedIds,
    sceneManager,
    interactionManager,
    setLastSavedAt,
    setMode,
    setEditSubMode,
    setTransformMode,
    setProportionalEnabled,
  ]);

  return (
    <div className="w-screen h-screen flex flex-col bg-zinc-950 text-zinc-200 overflow-hidden">
      <Toolbar
        sceneManager={sceneManager}
        interactionManager={interactionManager}
        onOpenProjects={() => setProjectsOpen(true)}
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

      <ProjectsModal
        isOpen={projectsOpen}
        onClose={() => setProjectsOpen(false)}
        sceneManager={sceneManager}
        interactionManager={interactionManager}
      />

      <ExportModal
        isOpen={exportOpen}
        onClose={() => setExportOpen(false)}
        sceneManager={sceneManager}
      />
    </div>
  );
}

export default App;
