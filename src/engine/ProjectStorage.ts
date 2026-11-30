import type { SavedProjectRecord, SerializedNode } from "../types/editor";

const DB_NAME = "polyforge_studio_db";
const DB_VERSION = 1;
const STORE_NAME = "projects";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function countSerializedNodes(nodes: SerializedNode[]): number {
  let total = 0;
  for (const n of nodes) {
    total += 1 + countSerializedNodes(n.children);
  }
  return total;
}

export class ProjectStorage {
  public static async listProjects(): Promise<SavedProjectRecord[]> {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result as SavedProjectRecord[]) || [];
        items.sort((a, b) => b.updatedAt - a.updatedAt);
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  }

  public static async saveProject(
    id: string,
    name: string,
    nodes: SerializedNode[],
  ): Promise<SavedProjectRecord> {
    const record: SavedProjectRecord = {
      id,
      name: name.trim() || "Untitled_Asset",
      updatedAt: Date.now(),
      nodeCount: countSerializedNodes(nodes),
      nodes,
    };

    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(record);
      req.onsuccess = () => resolve(record);
      req.onerror = () => reject(req.error);
    });
  }

  public static async loadProject(
    id: string,
  ): Promise<SavedProjectRecord | null> {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => resolve((req.result as SavedProjectRecord) || null);
      req.onerror = () => reject(req.error);
    });
  }

  public static async deleteProject(id: string): Promise<void> {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(id);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  public static downloadProjectJSON(name: string, nodes: SerializedNode[]) {
    const safeName = (name.trim() || "Untitled_Asset").replace(
      /[^a-zA-Z0-9_-]/g,
      "_",
    );
    const payload = {
      format: "polyforge-project",
      version: 1,
      name: name.trim() || "Untitled_Asset",
      exportedAt: new Date().toISOString(),
      nodes,
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeName}.polyforge.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  public static async parseProjectJSON(
    file: File,
  ): Promise<{ name: string; nodes: SerializedNode[] }> {
    const text = await file.text();
    const parsed = JSON.parse(text) as {
      name?: string;
      nodes?: SerializedNode[];
    };

    if (!parsed || !Array.isArray(parsed.nodes)) {
      throw new Error("Invalid .polyforge.json file structure.");
    }

    const fallbackName =
      file.name.replace(/\.polyforge\.json$|\.json$/i, "") ||
      "Imported_Project";
    return {
      name:
        typeof parsed.name === "string" && parsed.name.trim()
          ? parsed.name.trim()
          : fallbackName,
      nodes: parsed.nodes,
    };
  }
}
