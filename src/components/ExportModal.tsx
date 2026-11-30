import { useState, useMemo } from "react";
import { X, Download, Copy, Check, Code2 } from "lucide-react";
import { SceneManager } from "../engine/SceneManager";
import { Exporter } from "../engine/Exporter";

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  sceneManager: SceneManager | null;
}

export function ExportModal({
  isOpen,
  onClose,
  sceneManager,
}: ExportModalProps) {
  const [filename, setFilename] = useState("lowpoly_asset");
  const [mergeStatic, setMergeStatic] = useState(false);
  const [typescript, setTypescript] = useState(true);
  const [copied, setCopied] = useState(false);

  const generatedCode = useMemo(() => {
    if (!isOpen || !sceneManager) return "";
    return Exporter.generateThreeJSCode(sceneManager.assetRoot, {
      mergeStatic,
      typescript,
    });
  }, [isOpen, sceneManager, mergeStatic, typescript]);

  if (!isOpen || !sceneManager) return null;

  const handleDownloadGLB = async () => {
    await Exporter.exportGLB(
      sceneManager.assetRoot,
      filename || "lowpoly_asset",
    );
  };

  const handleCopyCode = async () => {
    await navigator.clipboard.writeText(generatedCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-zinc-950 border border-zinc-800 rounded shadow-2xl flex flex-col max-h-[85vh]">
        {/* Header */}
        <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Code2 className="w-4 h-4 text-orange-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              Export Asset (.glb & Three.js Code)
            </h2>
          </div>
          <button
            onClick={onClose}
            className="text-zinc-400 hover:text-zinc-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4 overflow-y-auto">
          {/* Binary GLB Section */}
          <div className="p-3 bg-zinc-900/70 border border-zinc-800 rounded space-y-2">
            <div className="text-xs font-semibold text-zinc-200">
              1. Binary glTF (.glb) — Recommended for Animated NPCs & Game
              Engines
            </div>
            <p className="text-[11px] text-zinc-400">
              Preserves full <code className="text-zinc-300">THREE.Group</code>{" "}
              hierarchy, pivot points, node names, and vertex colors.
            </p>
            <div className="flex gap-2 pt-1">
              <input
                type="text"
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
                placeholder="asset_name"
                className="flex-1 bg-zinc-950 border border-zinc-800 rounded-xs px-2.5 py-1.5 text-xs font-mono text-zinc-200 outline-none"
              />
              <button
                onClick={handleDownloadGLB}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-orange-500 hover:bg-orange-400 text-zinc-950 font-semibold text-xs rounded-xs"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download .glb</span>
              </button>
            </div>
          </div>

          {/* Code Export Section */}
          <div className="p-3 bg-zinc-900/70 border border-zinc-800 rounded space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-zinc-200">
                2. Standalone Three.js Code
              </span>

              <div className="flex items-center gap-4 text-xs text-zinc-300">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mergeStatic}
                    onChange={(e) => setMergeStatic(e.target.checked)}
                    className="accent-orange-500"
                  />
                  <span>Merge Static (1 Draw Call)</span>
                </label>

                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={typescript}
                    onChange={(e) => setTypescript(e.target.checked)}
                    className="accent-orange-500"
                  />
                  <span>TypeScript</span>
                </label>
              </div>
            </div>

            <div className="relative">
              <pre className="bg-zinc-950 border border-zinc-800 rounded-xs p-3 text-[11px] font-mono text-zinc-300 max-h-60 overflow-auto select-text">
                {generatedCode}
              </pre>
              <button
                onClick={handleCopyCode}
                className="absolute top-2 right-2 flex items-center gap-1 px-2.5 py-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs rounded-xs border border-zinc-700"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Code</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
