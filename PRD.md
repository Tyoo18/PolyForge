# PRD: PolyForge — Browser-Based Low-Poly 3D Asset & NPC Modeler

## 1. Overview

A lightweight, browser-based low-poly 3D modeling tool built with React, TypeScript, and Vanilla Three.js. Designed to rapidly create static environment props, furniture, and hierarchical blocky NPC characters, exporting directly to `.glb` and clean, reusable Three.js JavaScript/TypeScript functions.

## 2. Tech Stack & Dependencies

- **Framework:** React + TypeScript + Vite
- **3D Engine:** Vanilla `three` & `@types/three` (No React Three Fiber)
- **Three.js Addons:** `OrbitControls`, `TransformControls`, `GLTFExporter`, `BufferGeometryUtils`
- **State Management:** `zustand` with custom JSON geometry snapshot stack for Undo/Redo
- **UI & Styling:** Tailwind CSS + `lucide-react` (Tactile, flat, dark utilitarian interface)

## 3. Architecture & Folder Structure

Strictly decouple Three.js imperative logic from React UI:

- `src/types/editor.ts` — Shared TypeScript interfaces for modes, scene nodes, and snapshots.
- `src/store/useEditorStore.ts` — Zustand store syncing scene hierarchy (Outliner), active mode, selection, transform gizmo mode, snap settings, and active paint color.
- `src/engine/SceneManager.ts` — Scene, camera, renderer, lighting, grid helper, OrbitControls, TransformControls, primitive spawning, and `THREE.Group` hierarchy.
- `src/engine/GeometryEditor.ts` — Low-level `BufferGeometry` mutations (welded vertex translation, face extrusion, subdivision, mirror X-axis, pivot offsetting).
- `src/engine/InteractionManager.ts` — Raycasting for Object Mode, Face/Vertex selection markers, hover highlights, and Paint clicks.
- `src/engine/ColorManager.ts` — Per-object and per-face coloring via `BufferGeometry` `vertexColors` attribute.
- `src/engine/Exporter.ts` — `.glb` binary export (`GLTFExporter`) and clean Three.js code string generator (with optional geometry merging).
- `src/components/` — `Viewport.tsx`, `Toolbar.tsx`, `Outliner.tsx`, `Inspector.tsx`, `ExportModal.tsx`.

## 4. Core Functional Requirements

1. **Object Mode & Hierarchy:** Spawn `Box`, `Cylinder`, `Cone`, `Plane` with non-indexed geometry + `color` buffer attribute. Support `THREE.Group` nesting (e.g., `Torso -> Arm_L -> Hand_L`), grid snapping, and non-destructive Pivot Point editing.
2. **Edit Mode:** Vertex & Face selection with **Welded Vertices Rule** (transforming all vertices sharing `(x, y, z)` within `1e-5` epsilon so flat-shaded meshes never tear), **Mirror X-Axis**, **Face Extrude**, and **Subdivide**.
3. **Paint Mode:** Unified `vertexColors: true` material supporting whole-object fill and coplanar quad/triangle per-face painting.
4. **Export:** `.glb` download preserving hierarchy/names for animation, plus standalone Three.js JS/TS code generation with static geometry merge toggle.
