import {
  Box,
  Cylinder,
  Triangle,
  Square,
  Move,
  RotateCw,
  Maximize2,
  Magnet,
  Undo2,
  Redo2,
  Download,
  MousePointer,
  Edit3,
  Paintbrush,
  Copy,
} from "lucide-react";
import { useEditorStore } from "../store/useEditorStore";
import { SceneManager } from "../engine/SceneManager";
import { InteractionManager } from "../engine/InteractionManager";
import type { EditorMode, PrimitiveType, TransformMode } from "../types/editor";

interface ToolbarProps {
  sceneManager: SceneManager | null;
  interactionManager: InteractionManager | null;
  onOpenExport: () => void;
}

export function Toolbar({
  sceneManager,
  interactionManager,
  onOpenExport,
}: ToolbarProps) {
  const {
    mode,
    transformMode,
    snapEnabled,
    snapSize,
    selectedId,
    selectedIds,
    canUndo,
    canRedo,
    setMode,
    setTransformMode,
    setSnapEnabled,
    setSnapSize,
  } = useEditorStore();

  const handleAddPrimitive = (type: PrimitiveType) => {
    if (!sceneManager || !interactionManager) return;
    if (mode !== "OBJECT") setMode("OBJECT");
    sceneManager.addPrimitive(type, selectedId);
    interactionManager.refreshHelpers();
  };

  const handleModeChange = (nextMode: EditorMode) => {
    setMode(nextMode);
  };

  const handleTransformChange = (nextTransform: TransformMode) => {
    setTransformMode(nextTransform);
  };

  const handleDuplicate = () => {
    if (!sceneManager || !interactionManager) return;
    sceneManager.duplicateSelected();
    interactionManager.refreshHelpers();
  };

  const handleUndo = () => {
    if (!sceneManager || !interactionManager) return;
    sceneManager.undo();
    interactionManager.refreshHelpers();
  };

  const handleRedo = () => {
    if (!sceneManager || !interactionManager) return;
    sceneManager.redo();
    interactionManager.refreshHelpers();
  };

  return (
    <header className="h-12 bg-zinc-950 border-b border-zinc-800 px-3 flex items-center justify-between gap-2 shrink-0">
      {/* Brand + Mode Switcher */}
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2 pr-2 border-r border-zinc-800">
          <div className="w-2.5 h-2.5 bg-orange-500 rounded-xs" />
          <span className="font-mono font-bold text-xs tracking-wider text-zinc-100">
            POLYFORGE
          </span>
        </div>

        <div className="flex items-center bg-zinc-900 border border-zinc-800 rounded p-0.5">
          {(
            [
              { id: "OBJECT", label: "Object", icon: MousePointer },
              { id: "EDIT", label: "Edit", icon: Edit3 },
              { id: "PAINT", label: "Paint", icon: Paintbrush },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => handleModeChange(id)}
              className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-xs transition-colors ${
                mode === id
                  ? "bg-orange-500 text-zinc-950 font-semibold"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Center: Add Primitives + Transform Gizmo + Grid Snap */}
      <div className="flex items-center gap-2">
        <div className="flex items-center bg-zinc-900 border border-zinc-800 rounded p-0.5">
          <button
            onClick={() => handleAddPrimitive("box")}
            title="Add Cube"
            className="flex items-center gap-1 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 rounded-xs"
          >
            <Box className="w-3.5 h-3.5 text-orange-400" />
            <span>Cube</span>
          </button>
          <button
            onClick={() => handleAddPrimitive("cylinder")}
            title="Add Cylinder"
            className="flex items-center gap-1 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 rounded-xs"
          >
            <Cylinder className="w-3.5 h-3.5 text-orange-400" />
            <span>Cyl</span>
          </button>
          <button
            onClick={() => handleAddPrimitive("cone")}
            title="Add Cone"
            className="flex items-center gap-1 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 rounded-xs"
          >
            <Triangle className="w-3.5 h-3.5 text-orange-400" />
            <span>Cone</span>
          </button>
          <button
            onClick={() => handleAddPrimitive("plane")}
            title="Add Plane"
            className="flex items-center gap-1 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 rounded-xs"
          >
            <Square className="w-3.5 h-3.5 text-orange-400" />
            <span>Plane</span>
          </button>
        </div>

        {/* Transform Tools */}
        <div className="flex items-center bg-zinc-900 border border-zinc-800 rounded p-0.5">
          {(
            [
              { id: "translate", title: "Move (G)", icon: Move },
              { id: "rotate", title: "Rotate (R)", icon: RotateCw },
              { id: "scale", title: "Scale (S)", icon: Maximize2 },
            ] as const
          ).map(({ id, title, icon: Icon }) => (
            <button
              key={id}
              onClick={() => handleTransformChange(id)}
              title={title}
              className={`p-1.5 rounded-xs transition-colors ${
                transformMode === id && mode === "OBJECT"
                  ? "bg-zinc-700 text-orange-400"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
            </button>
          ))}
        </div>

        {/* Grid Snap */}
        <div className="flex items-center bg-zinc-900 border border-zinc-800 rounded p-0.5">
          <button
            onClick={() => setSnapEnabled(!snapEnabled)}
            title="Toggle Grid Snap"
            className={`flex items-center gap-1 px-2 py-1 text-xs rounded-xs ${
              snapEnabled
                ? "bg-zinc-800 text-sky-400"
                : "text-zinc-500 hover:text-zinc-300"
            }`}
          >
            <Magnet className="w-3.5 h-3.5" />
            <span>Snap</span>
          </button>
          <select
            value={snapSize}
            onChange={(e) => setSnapSize(Number(e.target.value))}
            disabled={!snapEnabled}
            className="bg-transparent text-xs font-mono text-zinc-300 px-1.5 py-1 outline-none disabled:opacity-40"
          >
            <option value={0.1} className="bg-zinc-900">
              0.10
            </option>
            <option value={0.25} className="bg-zinc-900">
              0.25
            </option>
            <option value={0.5} className="bg-zinc-900">
              0.50
            </option>
            <option value={1} className="bg-zinc-900">
              1.00
            </option>
          </select>
        </div>
      </div>

      {/* Right: Duplicate + Undo/Redo + Export */}
      <div className="flex items-center gap-2">
        <button
          onClick={handleDuplicate}
          disabled={selectedIds.length === 0}
          title="Duplicate Selected (Ctrl+D)"
          className="flex items-center gap-1 px-2 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-300 rounded-xs disabled:opacity-30"
        >
          <Copy className="w-3.5 h-3.5 text-orange-400" />
          <span>Dup</span>
        </button>

        <div className="flex items-center bg-zinc-900 border border-zinc-800 rounded p-0.5">
          <button
            onClick={handleUndo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
            className="p-1.5 text-zinc-300 hover:bg-zinc-800 rounded-xs disabled:opacity-30"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleRedo}
            disabled={!canRedo}
            title="Redo (Ctrl+Y)"
            className="p-1.5 text-zinc-300 hover:bg-zinc-800 rounded-xs disabled:opacity-30"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <button
          onClick={onOpenExport}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-zinc-100 hover:bg-white text-zinc-950 font-semibold text-xs rounded transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export</span>
        </button>
      </div>
    </header>
  );
}
