import { useRef } from "react";
import {
  Box,
  Cylinder,
  Globe,
  Triangle,
  Square,
  Move,
  RotateCw,
  Maximize2,
  Magnet,
  Undo2,
  Redo2,
  Download,
  Upload,
  FolderOpen,
} from "lucide-react";
import { useEditorStore } from "../store/useEditorStore";
import { SceneManager } from "../engine/SceneManager";
import { InteractionManager } from "../engine/InteractionManager";
import type { EditorMode, PrimitiveType, TransformMode } from "../types/editor";

interface ToolbarProps {
  sceneManager: SceneManager | null;
  interactionManager: InteractionManager | null;
  onOpenProjects: () => void;
  onOpenExport: () => void;
}

const PRIMITIVES: { type: PrimitiveType; label: string; icon: typeof Box }[] = [
  { type: "box", label: "Cube", icon: Box },
  { type: "cylinder", label: "Cylinder", icon: Cylinder },
  { type: "icosphere", label: "Icosphere", icon: Globe },
  { type: "cone", label: "Cone", icon: Triangle },
  { type: "plane", label: "Plane", icon: Square },
];

const MODES: { id: EditorMode; label: string }[] = [
  { id: "OBJECT", label: "Object" },
  { id: "EDIT", label: "Edit" },
  { id: "PAINT", label: "Paint" },
];

const TRANSFORMS: {
  id: TransformMode;
  label: string;
  keyHint: string;
  icon: typeof Move;
}[] = [
  { id: "translate", label: "Move", keyHint: "G", icon: Move },
  { id: "rotate", label: "Rotate", keyHint: "R", icon: RotateCw },
  { id: "scale", label: "Scale", keyHint: "S", icon: Maximize2 },
];

export function Toolbar({
  sceneManager,
  interactionManager,
  onOpenProjects,
  onOpenExport,
}: ToolbarProps) {
  const {
    projectName,
    lastSavedAt,
    mode,
    transformMode,
    snapEnabled,
    snapSize,
    canUndo,
    canRedo,
    selectedId,
    setMode,
    setTransformMode,
    toggleSnap,
    setSnapSize,
  } = useEditorStore();

  const glbImportRef = useRef<HTMLInputElement>(null);

  const handleAddPrimitive = (type: PrimitiveType) => {
    if (!sceneManager) return;
    sceneManager.addPrimitive(type, selectedId);
    interactionManager?.refreshHelpers();
  };

  const handleUndo = () => {
    sceneManager?.undo();
    interactionManager?.refreshHelpers();
  };

  const handleRedo = () => {
    sceneManager?.redo();
    interactionManager?.refreshHelpers();
  };

  const handleQuickImportGLB = async (file?: File) => {
    if (!file || !sceneManager) return;
    const ok = await sceneManager.importGLB(file);
    if (ok) {
      interactionManager?.refreshHelpers();
    }
  };

  return (
    <header className="h-11 bg-zinc-950 border-b border-zinc-800 px-3 flex items-center justify-between gap-2 shrink-0 select-none">
      {/* Brand + Project Drawer + Mode Switcher */}
      <div className="flex items-center gap-2.5">
        <div className="flex items-center gap-2">
          <div className="w-2.5 h-2.5 bg-orange-500 rounded-xs" />
          <span className="font-mono text-xs font-bold tracking-wider uppercase text-zinc-100">
            PolyForge
          </span>
        </div>

        <button
          onClick={onOpenProjects}
          title="Projects, Auto-Save & .JSON Backup (Ctrl+S to Save)"
          className="flex items-center gap-1.5 px-2 py-1 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 rounded text-xs text-zinc-200 transition-colors"
        >
          <FolderOpen className="w-3.5 h-3.5 text-orange-400 shrink-0" />
          <span className="font-mono text-[11px] max-w-[110px] truncate">
            {projectName}
          </span>
          {lastSavedAt && (
            <span
              title="Auto-saved in browser"
              className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
            />
          )}
        </button>

        <div className="h-5 w-px bg-zinc-800" />

        <div className="flex items-center bg-zinc-900 border border-zinc-800 rounded p-0.5">
          {MODES.map((m) => (
            <button
              key={m.id}
              onClick={() => setMode(m.id)}
              className={`px-2.5 py-1 text-xs font-medium rounded-xs transition-colors ${
                mode === m.id
                  ? "bg-orange-500 text-zinc-950 font-semibold"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* Add Primitives */}
      <div className="flex items-center gap-1 bg-zinc-900/80 border border-zinc-800 rounded px-1.5 py-0.5">
        <span className="text-[10px] font-mono uppercase text-zinc-500 px-1">
          Add
        </span>
        {PRIMITIVES.map(({ type, label, icon: Icon }) => (
          <button
            key={type}
            onClick={() => handleAddPrimitive(type)}
            title={`Add ${label}`}
            className="flex items-center gap-1 px-2 py-1 text-xs text-zinc-300 hover:text-white hover:bg-zinc-800 rounded-xs transition-colors"
          >
            <Icon className="w-3.5 h-3.5 text-orange-400" />
            <span className="hidden xl:inline">{label}</span>
          </button>
        ))}
      </div>

      {/* Gizmo Transform + Snap + Undo/Redo + Import/Export */}
      <div className="flex items-center gap-1.5">
        <div className="flex items-center bg-zinc-900 border border-zinc-800 rounded p-0.5">
          {TRANSFORMS.map(({ id, label, keyHint, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTransformMode(id)}
              title={`${label} (${keyHint})`}
              className={`p-1.5 rounded-xs transition-colors ${
                transformMode === id
                  ? "bg-zinc-700 text-orange-400"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
            </button>
          ))}
        </div>

        {/* Grid Snap */}
        <div className="flex items-center bg-zinc-900 border border-zinc-800 rounded p-0.5">
          <button
            onClick={toggleSnap}
            title="Toggle Grid Snap"
            className={`flex items-center gap-1 px-2 py-1 text-xs rounded-xs transition-colors ${
              snapEnabled
                ? "bg-sky-500/20 text-sky-300"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Magnet className="w-3.5 h-3.5" />
            <span className="font-mono text-[11px]">Snap</span>
          </button>
          <select
            value={snapSize}
            onChange={(e) => setSnapSize(parseFloat(e.target.value))}
            disabled={!snapEnabled}
            className="bg-transparent text-[11px] font-mono text-zinc-300 px-1 py-0.5 outline-none disabled:opacity-40"
          >
            <option value={0.1} className="bg-zinc-900">
              0.1
            </option>
            <option value={0.25} className="bg-zinc-900">
              0.25
            </option>
            <option value={0.5} className="bg-zinc-900">
              0.5
            </option>
            <option value={1} className="bg-zinc-900">
              1.0
            </option>
          </select>
        </div>

        {/* Undo / Redo */}
        <div className="flex items-center bg-zinc-900 border border-zinc-800 rounded p-0.5">
          <button
            onClick={handleUndo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
            className="p-1.5 text-zinc-300 hover:text-white disabled:opacity-35 rounded-xs"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleRedo}
            disabled={!canRedo}
            title="Redo (Ctrl+Y)"
            className="p-1.5 text-zinc-300 hover:text-white disabled:opacity-35 rounded-xs"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Import .GLB */}
        <input
          ref={glbImportRef}
          type="file"
          accept=".glb,.gltf"
          className="hidden"
          onChange={(e) => {
            handleQuickImportGLB(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <button
          onClick={() => glbImportRef.current?.click()}
          title="Import external .GLB / .GLTF model into scene"
          className="flex items-center gap-1.5 px-2.5 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 text-xs rounded transition-colors"
        >
          <Upload className="w-3.5 h-3.5 text-sky-400" />
          <span className="hidden lg:inline">Import</span>
        </button>

        {/* Export .GLB */}
        <button
          onClick={onOpenExport}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-orange-500 hover:bg-orange-400 text-zinc-950 font-semibold text-xs rounded transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export .GLB</span>
        </button>
      </div>
    </header>
  );
}

export default Toolbar;
