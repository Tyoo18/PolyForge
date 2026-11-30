import { useEffect, useRef, useState } from "react";
import {
  FolderOpen,
  FilePlus2,
  Save,
  Download,
  Upload,
  Box,
  Trash2,
  X,
  Clock,
  Check,
} from "lucide-react";
import { SceneManager } from "../engine/SceneManager";
import { InteractionManager } from "../engine/InteractionManager";
import { ProjectStorage } from "../engine/ProjectStorage";
import { useEditorStore } from "../store/useEditorStore";
import type { SavedProjectRecord } from "../types/editor";

interface ProjectsModalProps {
  isOpen: boolean;
  onClose: () => void;
  sceneManager: SceneManager | null;
  interactionManager: InteractionManager | null;
}

export function ProjectsModal({
  isOpen,
  onClose,
  sceneManager,
  interactionManager,
}: ProjectsModalProps) {
  const {
    projectId,
    projectName,
    lastSavedAt,
    setProjectInfo,
    setProjectName,
    setLastSavedAt,
  } = useEditorStore();

  const [projects, setProjects] = useState<SavedProjectRecord[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const jsonInputRef = useRef<HTMLInputElement>(null);
  const glbInputRef = useRef<HTMLInputElement>(null);

  const refreshList = async () => {
    try {
      const list = await ProjectStorage.listProjects();
      setProjects(list);
    } catch {
      setErrorMsg("Failed to read local browser storage.");
    }
  };

  useEffect(() => {
    if (isOpen) {
      setStatusMsg(null);
      setErrorMsg(null);
      refreshList();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSaveNow = async () => {
    if (!sceneManager) return;
    try {
      const serialized = sceneManager.getSerializedScene();
      const saved = await ProjectStorage.saveProject(
        projectId,
        projectName,
        serialized,
      );
      setLastSavedAt(saved.updatedAt);
      setStatusMsg("Saved to browser storage.");
      setErrorMsg(null);
      await refreshList();
    } catch {
      setErrorMsg("Failed to save project.");
    }
  };

  const handleNewProject = async () => {
    if (!sceneManager) return;
    sceneManager.newScene();
    interactionManager?.refreshHelpers();
    const state = useEditorStore.getState();
    const saved = await ProjectStorage.saveProject(
      state.projectId,
      state.projectName,
      sceneManager.getSerializedScene(),
    );
    setLastSavedAt(saved.updatedAt);
    setStatusMsg("Created new scene.");
    setErrorMsg(null);
    await refreshList();
  };

  const handleOpenSaved = async (record: SavedProjectRecord) => {
    if (!sceneManager) return;
    sceneManager.loadSerializedScene(record.nodes, true);
    setProjectInfo(record.id, record.name, record.updatedAt);
    interactionManager?.refreshHelpers();
    onClose();
  };

  const handleDeleteSaved = async (id: string) => {
    await ProjectStorage.deleteProject(id);
    await refreshList();
  };

  const handleDownloadJSON = () => {
    if (!sceneManager) return;
    ProjectStorage.downloadProjectJSON(
      projectName,
      sceneManager.getSerializedScene(),
    );
    setStatusMsg("Downloaded .polyforge.json backup.");
  };

  const handleImportJSON = async (file?: File) => {
    if (!file || !sceneManager) return;
    try {
      const parsed = await ProjectStorage.parseProjectJSON(file);
      const newId = crypto.randomUUID();
      sceneManager.loadSerializedScene(parsed.nodes, true);
      setProjectInfo(newId, parsed.name, null);
      const saved = await ProjectStorage.saveProject(
        newId,
        parsed.name,
        parsed.nodes,
      );
      setLastSavedAt(saved.updatedAt);
      interactionManager?.refreshHelpers();
      onClose();
    } catch {
      setErrorMsg("Invalid .polyforge.json file.");
    }
  };

  const handleImportGLB = async (file?: File) => {
    if (!file || !sceneManager) return;
    const ok = await sceneManager.importGLB(file);
    if (!ok) {
      setErrorMsg("Failed to parse .GLB / .GLTF mesh.");
      return;
    }
    interactionManager?.refreshHelpers();
    onClose();
  };

  const formatTime = (ts: number) =>
    new Date(ts).toLocaleString([], {
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className="w-full max-w-xl bg-zinc-950 border border-zinc-800 rounded shadow-2xl flex flex-col max-h-[85vh]">
        {/* Header */}
        <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FolderOpen className="w-4 h-4 text-orange-400" />
            <span className="text-xs font-mono uppercase tracking-wider text-zinc-200">
              Project & File Management
            </span>
          </div>
          <button
            onClick={onClose}
            className="p-1 text-zinc-400 hover:text-zinc-100 rounded-xs"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Active Project Controls */}
        <div className="p-4 border-b border-zinc-800 space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-mono uppercase text-zinc-400">
              Current Project Name
            </label>
            {lastSavedAt && (
              <span className="flex items-center gap-1 text-[11px] font-mono text-emerald-400">
                <Check className="w-3 h-3" />
                <span>Auto-saved {formatTime(lastSavedAt)}</span>
              </span>
            )}
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              placeholder="Project name..."
              className="flex-1 bg-zinc-900 border border-zinc-800 focus:border-orange-500 rounded-xs px-2.5 py-1.5 text-xs font-mono text-zinc-100 outline-none"
            />
            <button
              onClick={handleSaveNow}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-orange-500 hover:bg-orange-400 text-zinc-950 font-semibold text-xs rounded-xs"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save Now</span>
            </button>
          </div>

          {/* File Actions Row */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1">
            <button
              onClick={handleNewProject}
              className="flex items-center justify-center gap-1.5 py-2 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-200 rounded-xs"
            >
              <FilePlus2 className="w-3.5 h-3.5 text-sky-400" />
              <span>New Scene</span>
            </button>

            <button
              onClick={handleDownloadJSON}
              className="flex items-center justify-center gap-1.5 py-2 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-200 rounded-xs"
            >
              <Download className="w-3.5 h-3.5 text-emerald-400" />
              <span>Save .JSON</span>
            </button>

            <button
              onClick={() => jsonInputRef.current?.click()}
              className="flex items-center justify-center gap-1.5 py-2 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-200 rounded-xs"
            >
              <Upload className="w-3.5 h-3.5 text-amber-400" />
              <span>Load .JSON</span>
            </button>

            <button
              onClick={() => glbInputRef.current?.click()}
              className="flex items-center justify-center gap-1.5 py-2 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-200 rounded-xs"
            >
              <Box className="w-3.5 h-3.5 text-orange-400" />
              <span>Import .GLB</span>
            </button>

            <input
              ref={jsonInputRef}
              type="file"
              accept=".json,.polyforge.json"
              className="hidden"
              onChange={(e) => {
                handleImportJSON(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <input
              ref={glbInputRef}
              type="file"
              accept=".glb,.gltf"
              className="hidden"
              onChange={(e) => {
                handleImportGLB(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>

          {statusMsg && (
            <p className="text-[11px] font-mono text-emerald-400">
              {statusMsg}
            </p>
          )}
          {errorMsg && (
            <p className="text-[11px] font-mono text-red-400">{errorMsg}</p>
          )}
        </div>

        {/* Local IndexedDB Saved Projects */}
        <div className="p-4 flex-1 overflow-y-auto space-y-2">
          <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
            Browser Auto-Saved Projects ({projects.length})
          </div>

          {projects.length === 0 ? (
            <div className="p-4 bg-zinc-900/50 border border-zinc-800/80 rounded-xs text-xs text-zinc-500 text-center">
              No saved projects in browser storage yet.
            </div>
          ) : (
            <div className="space-y-1.5">
              {projects.map((item) => {
                const isCurrent = item.id === projectId;
                return (
                  <div
                    key={item.id}
                    className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xs border ${
                      isCurrent
                        ? "bg-orange-500/10 border-orange-500/50"
                        : "bg-zinc-900/70 border-zinc-800"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-zinc-100 truncate">
                          {item.name}
                        </span>
                        {isCurrent && (
                          <span className="px-1.5 py-0.5 text-[10px] font-mono bg-orange-500/20 text-orange-300 rounded-xs">
                            ACTIVE
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-500 mt-0.5">
                        <span>{item.nodeCount} nodes</span>
                        <span>•</span>
                        <span className="flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {formatTime(item.updatedAt)}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {!isCurrent && (
                        <button
                          onClick={() => handleOpenSaved(item)}
                          className="px-2.5 py-1 bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-100 rounded-xs"
                        >
                          Open
                        </button>
                      )}
                      <button
                        onClick={() => handleDeleteSaved(item.id)}
                        title="Delete Saved Project"
                        className="p-1.5 bg-zinc-800 hover:bg-red-950/70 text-zinc-400 hover:text-red-400 rounded-xs"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default ProjectsModal;
