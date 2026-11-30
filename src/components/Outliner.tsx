import { useState, useMemo } from "react";
import {
  FolderPlus,
  Folder,
  Box,
  Eye,
  EyeOff,
  Trash2,
  ChevronRight,
  ChevronDown,
  CornerLeftUp,
  Group,
} from "lucide-react";
import { useEditorStore } from "../store/useEditorStore";
import { SceneManager } from "../engine/SceneManager";
import { InteractionManager } from "../engine/InteractionManager";
import type { SceneNodeData } from "../types/editor";

interface OutlinerProps {
  sceneManager: SceneManager | null;
  interactionManager: InteractionManager | null;
}

export function Outliner({ sceneManager, interactionManager }: OutlinerProps) {
  const { nodes, selectedId, selectedIds } = useEditorStore();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draggedId, setDraggedId] = useState<string | null>(null);

  // Flattened visible order for Shift+Click range selection
  const flatVisibleIds = useMemo(() => {
    const list: string[] = [];
    const walk = (items: SceneNodeData[]) => {
      for (const item of items) {
        list.push(item.id);
        if (item.type === "group" && !collapsed[item.id]) {
          walk(item.children);
        }
      }
    };
    walk(nodes);
    return list;
  }, [nodes, collapsed]);

  const handleCreateEmptyGroup = () => {
    if (!sceneManager || !interactionManager) return;
    sceneManager.createGroup(undefined, selectedId);
    interactionManager.refreshHelpers();
  };

  const handleGroupSelected = () => {
    if (!sceneManager || !interactionManager) return;
    sceneManager.groupSelected();
    interactionManager.refreshHelpers();
  };

  const handleNodeClick = (e: React.MouseEvent, id: string) => {
    if (!sceneManager || !interactionManager) return;

    if (e.shiftKey && selectedId && flatVisibleIds.includes(selectedId)) {
      const idxA = flatVisibleIds.indexOf(selectedId);
      const idxB = flatVisibleIds.indexOf(id);
      if (idxA !== -1 && idxB !== -1) {
        const [start, end] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
        const rangeIds = flatVisibleIds.slice(start, end + 1);
        sceneManager.selectMultiple(
          e.ctrlKey || e.metaKey ? [...selectedIds, ...rangeIds] : rangeIds,
        );
        interactionManager.refreshHelpers();
        return;
      }
    }

    if (e.ctrlKey || e.metaKey) {
      sceneManager.toggleSelectObject(id);
    } else {
      sceneManager.selectObject(id);
    }
    interactionManager.refreshHelpers();
  };

  const handleStartRename = (node: SceneNodeData) => {
    setEditingId(node.id);
    setDraftName(node.name);
  };

  const handleCommitRename = () => {
    if (editingId && sceneManager) {
      sceneManager.renameNode(editingId, draftName);
    }
    setEditingId(null);
  };

  const handleMoveToRoot = () => {
    if (!sceneManager || !interactionManager) return;
    for (const id of selectedIds) {
      sceneManager.reparentNode(id, null);
    }
    interactionManager.refreshHelpers();
  };

  const renderNode = (node: SceneNodeData, depth = 0) => {
    const isSelected = selectedIds.includes(node.id);
    const isPrimary = selectedId === node.id;
    const isCollapsed = !!collapsed[node.id];

    return (
      <div key={node.id}>
        <div
          draggable
          onDragStart={(e) => {
            e.stopPropagation();
            setDraggedId(node.id);
          }}
          onDragOver={(e) => {
            if (node.type === "group" && draggedId && draggedId !== node.id) {
              e.preventDefault();
              e.stopPropagation();
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (
              node.type === "group" &&
              draggedId &&
              draggedId !== node.id &&
              sceneManager
            ) {
              sceneManager.reparentNode(draggedId, node.id);
              interactionManager?.refreshHelpers();
            }
            setDraggedId(null);
          }}
          onClick={(e) => handleNodeClick(e, node.id)}
          onDoubleClick={() => handleStartRename(node)}
          style={{ paddingLeft: `${depth * 14 + 8}px` }}
          className={`group flex items-center justify-between pr-2 py-1.5 text-xs cursor-pointer border-b border-zinc-900/60 ${
            isPrimary
              ? "bg-orange-500/20 text-orange-300 font-medium"
              : isSelected
                ? "bg-orange-500/10 text-orange-200"
                : "text-zinc-300 hover:bg-zinc-900"
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {node.type === "group" ? (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setCollapsed((prev) => ({
                    ...prev,
                    [node.id]: !prev[node.id],
                  }));
                }}
                className="text-zinc-500 hover:text-zinc-200"
              >
                {isCollapsed ? (
                  <ChevronRight className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            ) : (
              <span className="w-3.5" />
            )}

            {node.type === "group" ? (
              <Folder className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            ) : (
              <Box className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            )}

            {editingId === node.id ? (
              <input
                autoFocus
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                onBlur={handleCommitRename}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleCommitRename();
                  if (e.key === "Escape") setEditingId(null);
                }}
                onClick={(e) => e.stopPropagation()}
                className="bg-zinc-950 border border-orange-500 text-zinc-100 px-1 py-0.5 text-xs rounded-xs w-full outline-none"
              />
            ) : (
              <span className="truncate">{node.name}</span>
            )}
          </div>

          <div className="flex items-center gap-1 opacity-70 group-hover:opacity-100">
            <button
              onClick={(e) => {
                e.stopPropagation();
                sceneManager?.toggleVisibility(node.id);
                interactionManager?.refreshHelpers();
              }}
              title={node.visible ? "Hide" : "Show"}
              className="p-0.5 text-zinc-400 hover:text-zinc-100"
            >
              {node.visible ? (
                <Eye className="w-3.5 h-3.5" />
              ) : (
                <EyeOff className="w-3.5 h-3.5 text-zinc-600" />
              )}
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                sceneManager?.deleteNode(node.id);
                interactionManager?.refreshHelpers();
              }}
              title="Delete"
              className="p-0.5 text-zinc-400 hover:text-red-400"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {node.type === "group" &&
          !isCollapsed &&
          node.children.map((child) => renderNode(child, depth + 1))}
      </div>
    );
  };

  return (
    <aside className="w-64 bg-zinc-950 border-r border-zinc-800 flex flex-col shrink-0">
      <div className="h-9 px-3 border-b border-zinc-800 flex items-center justify-between">
        <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
          Outliner {selectedIds.length > 1 ? `(${selectedIds.length})` : ""}
        </span>
        <div className="flex items-center gap-1">
          <button
            onClick={handleMoveToRoot}
            disabled={selectedIds.length === 0}
            title="Unparent (Move to Root)"
            className="p-1 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 rounded-xs disabled:opacity-30"
          >
            <CornerLeftUp className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleGroupSelected}
            disabled={selectedIds.length === 0}
            title="Group Selected (Ctrl+G)"
            className="p-1 text-zinc-400 hover:text-amber-300 hover:bg-zinc-900 rounded-xs disabled:opacity-30"
          >
            <Group className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleCreateEmptyGroup}
            title="New Empty Group"
            className="flex items-center gap-1 px-1.5 py-0.5 text-xs text-zinc-300 hover:bg-zinc-900 border border-zinc-800 rounded-xs"
          >
            <FolderPlus className="w-3.5 h-3.5 text-amber-400" />
            <span>New</span>
          </button>
        </div>
      </div>

      <div
        onDragOver={(e) => {
          if (draggedId) e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          if (draggedId && sceneManager) {
            sceneManager.reparentNode(draggedId, null);
            interactionManager?.refreshHelpers();
          }
          setDraggedId(null);
        }}
        className="flex-1 overflow-y-auto"
      >
        {nodes.length === 0 ? (
          <div className="p-4 text-xs text-zinc-500 text-center">
            No objects in scene. Add a primitive from the top bar.
          </div>
        ) : (
          nodes.map((n) => renderNode(n))
        )}
      </div>

      <div className="p-2.5 border-t border-zinc-800 text-[11px] text-zinc-500 leading-relaxed">
        <span className="text-zinc-300">Ctrl/Shift+Click</span> to multi-select,
        then press <span className="text-amber-400">Ctrl+G</span> to group.
        Double-click to rename.
      </div>
    </aside>
  );
}
