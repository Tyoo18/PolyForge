import * as THREE from "three";
import { SceneManager } from "./SceneManager";
import { useEditorStore } from "../store/useEditorStore";
import type { EditSubMode, ProportionalFalloff } from "../types/editor";

interface VertexCluster {
  id: number;
  position: THREE.Vector3;
  indices: number[]; // non-indexed vertex indices sharing this position
}

interface LogicalEdge {
  key: string;
  a: number; // cluster id
  b: number; // cluster id
}

export class InteractionManager {
  private sm: SceneManager;
  private raycaster = new THREE.Raycaster();
  private pointerNDC = new THREE.Vector2();

  // Object-mode multi-select & pivot helpers
  private proxyGroup = new THREE.Group();
  private proxyStartPos = new THREE.Vector3();
  private proxyStartQuat = new THREE.Quaternion();
  private proxyStartScale = new THREE.Vector3(1, 1, 1);
  private proxyChildStart = new Map<
    THREE.Object3D,
    { pos: THREE.Vector3; quat: THREE.Quaternion; scale: THREE.Vector3 }
  >();

  private pivotHelper = new THREE.Object3D();
  private pivotStartWorld = new THREE.Vector3();

  // Edit-mode topology & selection state
  private activeMeshId: string | null = null;
  private clusters: VertexCluster[] = [];
  private edges: LogicalEdge[] = [];
  private triCount = 0;

  private selectedClusters = new Set<number>();
  private selectedEdges = new Set<string>();
  private selectedFaces = new Set<number>();

  // Edit-mode 3D visual overlays (inside helperGroup)
  private editOverlayGroup = new THREE.Group();
  private edgeLines: THREE.LineSegments | null = null;
  private faceHighlightMesh: THREE.Mesh | null = null;
  private proportionalRing: THREE.LineLoop | null = null;

  // Edit-mode gizmo proxy
  private editGizmoProxy = new THREE.Object3D();
  private editDragStartCentroid = new THREE.Vector3();
  private editDragStartQuat = new THREE.Quaternion();
  private editDragStartScale = new THREE.Vector3(1, 1, 1);
  private editDragInitialPositions = new Map<number, THREE.Vector3>();

  // Marquee Box-Select overlay
  private marqueeEl: HTMLDivElement | null = null;
  private boxDrag = {
    active: false,
    startX: 0,
    startY: 0,
    additive: false,
  };

  private isGizmoDragging = false;
  private unsubscribeStore: () => void;

  constructor(sceneManager: SceneManager) {
    this.sm = sceneManager;
    this.raycaster.params.Line = { threshold: 0.08 };

    this.proxyGroup.name = "MultiSelectProxy";
    this.pivotHelper.name = "PivotEditHelper";
    this.editGizmoProxy.name = "EditGizmoProxy";
    this.editOverlayGroup.name = "EditOverlays";

    this.sm.helperGroup.add(this.proxyGroup);
    this.sm.helperGroup.add(this.pivotHelper);
    this.sm.helperGroup.add(this.editGizmoProxy);
    this.sm.helperGroup.add(this.editOverlayGroup);

    this.setupMarqueeOverlay();

    this.sm.transformControls.addEventListener(
      "dragging-changed",
      this.handleGizmoDraggingChanged,
    );
    this.sm.transformControls.addEventListener(
      "objectChange",
      this.handleGizmoObjectChange,
    );

    const dom = this.sm.renderer.domElement;
    dom.addEventListener("pointerdown", this.handlePointerDown, true);
    window.addEventListener("pointermove", this.handlePointerMove);
    window.addEventListener("pointerup", this.handlePointerUp);
    dom.addEventListener("wheel", this.handleWheel, { passive: false });
    window.addEventListener("keydown", this.handleKeyDown);

    this.unsubscribeStore = useEditorStore.subscribe((state, prev) => {
      if (state.transformMode !== prev.transformMode) {
        this.sm.setTransformGizmoMode(state.transformMode);
      }
      if (
        state.snapEnabled !== prev.snapEnabled ||
        state.snapSize !== prev.snapSize
      ) {
        this.sm.applySnapSettings();
      }
      if (
        state.mode !== prev.mode ||
        state.editSubMode !== prev.editSubMode ||
        state.selectedId !== prev.selectedId ||
        state.selectedIds !== prev.selectedIds ||
        state.xrayVertices !== prev.xrayVertices ||
        state.mirrorX !== prev.mirrorX ||
        state.proportionalEnabled !== prev.proportionalEnabled ||
        state.proportionalRadius !== prev.proportionalRadius ||
        state.pivotMode !== prev.pivotMode
      ) {
        this.sm.applySnapSettings();
        this.refreshHelpers();
      }
    });

    this.refreshHelpers();
  }

  public dispose() {
    this.unsubscribeStore();
    this.sm.transformControls.removeEventListener(
      "dragging-changed",
      this.handleGizmoDraggingChanged,
    );
    this.sm.transformControls.removeEventListener(
      "objectChange",
      this.handleGizmoObjectChange,
    );

    const dom = this.sm.renderer.domElement;
    dom.removeEventListener("pointerdown", this.handlePointerDown, true);
    window.removeEventListener("pointermove", this.handlePointerMove);
    window.removeEventListener("pointerup", this.handlePointerUp);
    dom.removeEventListener("wheel", this.handleWheel);
    window.removeEventListener("keydown", this.handleKeyDown);

    this.clearEditOverlays();
    if (this.marqueeEl?.parentNode) {
      this.marqueeEl.parentNode.removeChild(this.marqueeEl);
    }
  }

  private detachPrimitiveParams(mesh: THREE.Mesh) {
    if (mesh.userData.primitiveParams) {
      delete mesh.userData.primitiveParams;
      useEditorStore.getState().setSelectedPrimitiveParams(null);
    }
  }

  private setupMarqueeOverlay() {
    const parent = this.sm.renderer.domElement.parentElement;
    if (!parent) return;
    const el = document.createElement("div");
    el.style.position = "fixed";
    el.style.border = "1px dashed #fb923c";
    el.style.backgroundColor = "rgba(249, 115, 22, 0.14)";
    el.style.pointerEvents = "none";
    el.style.zIndex = "50";
    el.style.display = "none";
    parent.appendChild(el);
    this.marqueeEl = el;
  }

  // --- Public Refresh & Topology Rebuild ---

  public refreshHelpers() {
    if (this.isGizmoDragging) return;

    const { mode, selectedId, selectedIds, pivotMode } =
      useEditorStore.getState();

    if (mode !== "EDIT") {
      this.clearEditOverlays();
      this.activeMeshId = null;
      useEditorStore.getState().setEditMeasurement(null);
    }

    if (mode === "OBJECT") {
      if (selectedIds.length === 0) {
        this.sm.transformControls.detach();
        return;
      }

      if (selectedIds.length === 1 && pivotMode) {
        const obj = this.sm.getObjectById(selectedId);
        if (obj) {
          obj.updateWorldMatrix(true, false);
          obj.getWorldPosition(this.pivotHelper.position);
          this.pivotStartWorld.copy(this.pivotHelper.position);
          this.sm.transformControls.attach(this.pivotHelper);
          return;
        }
      }

      if (selectedIds.length === 1) {
        const obj = this.sm.getObjectById(selectedId);
        if (obj) {
          this.sm.transformControls.attach(obj);
        } else {
          this.sm.transformControls.detach();
        }
        return;
      }

      const targets = this.sm.getTopLevelSelectedObjects();
      if (targets.length === 0) {
        this.sm.transformControls.detach();
        return;
      }

      const centroid = new THREE.Vector3();
      const wp = new THREE.Vector3();
      for (const t of targets) {
        t.updateWorldMatrix(true, false);
        t.getWorldPosition(wp);
        centroid.add(wp);
      }
      centroid.divideScalar(targets.length);

      this.proxyGroup.position.copy(centroid);
      this.proxyGroup.rotation.set(0, 0, 0);
      this.proxyGroup.scale.set(1, 1, 1);
      this.sm.transformControls.attach(this.proxyGroup);
      return;
    }

    if (mode === "EDIT") {
      const obj = this.sm.getObjectById(selectedId);
      if (!(obj instanceof THREE.Mesh) || selectedIds.length !== 1) {
        this.clearEditOverlays();
        this.activeMeshId = null;
        this.sm.transformControls.detach();
        useEditorStore.getState().setEditMeasurement(null);
        return;
      }

      if (this.activeMeshId !== selectedId) {
        this.activeMeshId = selectedId;
        this.selectedClusters.clear();
        this.selectedEdges.clear();
        this.selectedFaces.clear();
      }

      this.rebuildTopology(obj);
      this.rebuildEditVisuals(obj);
      this.attachEditGizmo(obj);
      this.updateEditMeasurement(obj);
      return;
    }

    // PAINT mode
    this.sm.transformControls.detach();
  }

  private rebuildTopology(mesh: THREE.Mesh) {
    const pos = mesh.geometry.getAttribute("position");
    this.clusters = [];
    this.edges = [];
    this.triCount = Math.floor(pos.count / 3);

    const clusterMap = new Map<string, number>();
    const vertToCluster = new Int32Array(pos.count);

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const key = `${Math.round(x * 10000)}_${Math.round(y * 10000)}_${Math.round(z * 10000)}`;

      let cid = clusterMap.get(key);
      if (cid === undefined) {
        cid = this.clusters.length;
        clusterMap.set(key, cid);
        this.clusters.push({
          id: cid,
          position: new THREE.Vector3(x, y, z),
          indices: [],
        });
      }
      this.clusters[cid].indices.push(i);
      vertToCluster[i] = cid;
    }

    const edgeSet = new Set<string>();
    for (let t = 0; t < this.triCount; t++) {
      const c0 = vertToCluster[t * 3];
      const c1 = vertToCluster[t * 3 + 1];
      const c2 = vertToCluster[t * 3 + 2];

      const pairs: [number, number][] = [
        [c0, c1],
        [c1, c2],
        [c2, c0],
      ];
      for (const [a, b] of pairs) {
        if (a === b) continue;
        const minC = Math.min(a, b);
        const maxC = Math.max(a, b);
        const key = `${minC}_${maxC}`;
        if (!edgeSet.has(key)) {
          edgeSet.add(key);
          this.edges.push({ key, a: minC, b: maxC });
        }
      }
    }

    for (const cid of Array.from(this.selectedClusters)) {
      if (cid >= this.clusters.length) this.selectedClusters.delete(cid);
    }
    for (const eKey of Array.from(this.selectedEdges)) {
      if (!edgeSet.has(eKey)) this.selectedEdges.delete(eKey);
    }
    for (const fIdx of Array.from(this.selectedFaces)) {
      if (fIdx >= this.triCount) this.selectedFaces.delete(fIdx);
    }
  }

  private clearEditOverlays() {
    while (this.editOverlayGroup.children.length > 0) {
      const child = this.editOverlayGroup.children[0];
      if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose());
        } else {
          child.material.dispose();
        }
      }
      this.editOverlayGroup.remove(child);
    }
    this.edgeLines = null;
    this.faceHighlightMesh = null;
    this.proportionalRing = null;
  }

  private rebuildEditVisuals(mesh: THREE.Mesh) {
    this.clearEditOverlays();
    mesh.updateWorldMatrix(true, false);

    const {
      editSubMode,
      xrayVertices,
      proportionalEnabled,
      proportionalRadius,
    } = useEditorStore.getState();

    // 1. Wireframe Edge Lines
    const linePositions: number[] = [];
    const lineColors: number[] = [];
    const wa = new THREE.Vector3();
    const wb = new THREE.Vector3();

    for (const edge of this.edges) {
      wa.copy(this.clusters[edge.a].position).applyMatrix4(mesh.matrixWorld);
      wb.copy(this.clusters[edge.b].position).applyMatrix4(mesh.matrixWorld);
      linePositions.push(wa.x, wa.y, wa.z, wb.x, wb.y, wb.z);

      const isSel = editSubMode === "EDGE" && this.selectedEdges.has(edge.key);
      const r = isSel ? 0.98 : 0.75;
      const g = isSel ? 0.45 : 0.78;
      const b = isSel ? 0.09 : 0.85;
      lineColors.push(r, g, b, r, g, b);
    }

    const lineGeom = new THREE.BufferGeometry();
    lineGeom.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(linePositions, 3),
    );
    lineGeom.setAttribute(
      "color",
      new THREE.Float32BufferAttribute(lineColors, 3),
    );

    const lineMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      depthTest: !xrayVertices,
      transparent: true,
      opacity: xrayVertices ? 0.45 : 0.85,
    });
    this.edgeLines = new THREE.LineSegments(lineGeom, lineMat);
    this.editOverlayGroup.add(this.edgeLines);

    // 2. Vertex Handles (shown in VERTEX mode)
    if (editSubMode === "VERTEX" && this.clusters.length > 0) {
      const handleRadius = this.clusters.length > 180 ? 0.018 : 0.026;
      const sphereGeom = new THREE.SphereGeometry(handleRadius, 8, 8);
      const sphereMat = new THREE.MeshBasicMaterial({
        depthTest: !xrayVertices,
        transparent: true,
        opacity: xrayVertices ? 0.85 : 1,
      });

      const inst = new THREE.InstancedMesh(
        sphereGeom,
        sphereMat,
        this.clusters.length,
      );
      const dummy = new THREE.Object3D();
      const colNormal = new THREE.Color("#38bdf8");
      const colSelected = new THREE.Color("#f97316");

      for (let i = 0; i < this.clusters.length; i++) {
        dummy.position
          .copy(this.clusters[i].position)
          .applyMatrix4(mesh.matrixWorld);
        const sel = this.selectedClusters.has(i);
        dummy.scale.setScalar(sel ? 1.35 : 1.0);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
        inst.setColorAt(i, sel ? colSelected : colNormal);
      }

      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      this.editOverlayGroup.add(inst);
    }

    // 3. Selected Faces Highlight Overlay
    if (editSubMode === "FACE" && this.selectedFaces.size > 0) {
      const pos = mesh.geometry.getAttribute("position");
      const norm = mesh.geometry.getAttribute("normal");
      const highlightVerts: number[] = [];
      const v = new THREE.Vector3();
      const n = new THREE.Vector3();

      for (const fIdx of this.selectedFaces) {
        if (fIdx < 0 || fIdx >= this.triCount) continue;
        for (let k = 0; k < 3; k++) {
          const vi = fIdx * 3 + k;
          v.fromBufferAttribute(pos, vi);
          if (norm) {
            n.fromBufferAttribute(norm, vi);
            v.addScaledVector(n, 0.002);
          }
          v.applyMatrix4(mesh.matrixWorld);
          highlightVerts.push(v.x, v.y, v.z);
        }
      }

      const fGeom = new THREE.BufferGeometry();
      fGeom.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(highlightVerts, 3),
      );
      const fMat = new THREE.MeshBasicMaterial({
        color: "#f97316",
        transparent: true,
        opacity: 0.36,
        side: THREE.DoubleSide,
        depthTest: !xrayVertices,
      });
      this.faceHighlightMesh = new THREE.Mesh(fGeom, fMat);
      this.editOverlayGroup.add(this.faceHighlightMesh);
    }

    // 4. Proportional Editing Falloff Ring
    const activeSet = this.getEffectiveSelectedClusters();
    if (proportionalEnabled && activeSet.size > 0) {
      const centroid = this.computeWorldCentroid(mesh, activeSet);
      const ringPts: number[] = [];
      const segs = 48;
      for (let i = 0; i < segs; i++) {
        const theta = (i / segs) * Math.PI * 2;
        ringPts.push(
          centroid.x + Math.cos(theta) * proportionalRadius,
          centroid.y,
          centroid.z + Math.sin(theta) * proportionalRadius,
        );
      }
      const rGeom = new THREE.BufferGeometry();
      rGeom.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(ringPts, 3),
      );
      const rMat = new THREE.LineBasicMaterial({
        color: "#fb923c",
        transparent: true,
        opacity: 0.65,
        depthTest: false,
      });
      this.proportionalRing = new THREE.LineLoop(rGeom, rMat);
      this.editOverlayGroup.add(this.proportionalRing);
    }
  }

  private getEffectiveSelectedClusters(): Set<number> {
    const { editSubMode } = useEditorStore.getState();
    const set = new Set<number>();

    if (editSubMode === "VERTEX") {
      for (const c of this.selectedClusters) set.add(c);
    } else if (editSubMode === "EDGE") {
      for (const key of this.selectedEdges) {
        const [a, b] = key.split("_").map(Number);
        if (!Number.isNaN(a)) set.add(a);
        if (!Number.isNaN(b)) set.add(b);
      }
    } else if (editSubMode === "FACE") {
      const mesh = this.sm.getObjectById(this.activeMeshId);
      if (mesh instanceof THREE.Mesh) {
        const pos = mesh.geometry.getAttribute("position");
        for (const fIdx of this.selectedFaces) {
          for (let k = 0; k < 3; k++) {
            const vi = fIdx * 3 + k;
            const cid = this.findClusterByVertexIndex(vi, pos);
            if (cid !== -1) set.add(cid);
          }
        }
      }
    }
    return set;
  }

  private findClusterByVertexIndex(
    vi: number,
    pos: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  ): number {
    if (vi < 0 || vi >= pos.count) return -1;
    for (let i = 0; i < this.clusters.length; i++) {
      if (this.clusters[i].indices.includes(vi)) return i;
    }
    return -1;
  }

  private computeWorldCentroid(
    mesh: THREE.Mesh,
    clusterIds: Set<number>,
  ): THREE.Vector3 {
    const centroid = new THREE.Vector3();
    if (clusterIds.size === 0) return centroid;
    const wp = new THREE.Vector3();
    for (const cid of clusterIds) {
      if (!this.clusters[cid]) continue;
      wp.copy(this.clusters[cid].position).applyMatrix4(mesh.matrixWorld);
      centroid.add(wp);
    }
    centroid.divideScalar(clusterIds.size);
    return centroid;
  }

  private attachEditGizmo(mesh: THREE.Mesh) {
    const activeSet = this.getEffectiveSelectedClusters();
    if (activeSet.size === 0) {
      this.sm.transformControls.detach();
      return;
    }

    const centroid = this.computeWorldCentroid(mesh, activeSet);
    this.editGizmoProxy.position.copy(centroid);
    this.editGizmoProxy.rotation.set(0, 0, 0);
    this.editGizmoProxy.scale.set(1, 1, 1);
    this.sm.transformControls.attach(this.editGizmoProxy);
  }

  // --- Live Angle (deg) & Length Measurement HUD ---

  private updateEditMeasurement(mesh: THREE.Mesh) {
    const { editSubMode } = useEditorStore.getState();
    mesh.updateWorldMatrix(true, false);

    const worldCluster = (cid: number) =>
      this.clusters[cid].position.clone().applyMatrix4(mesh.matrixWorld);

    const fmtNum = (n: number) => (Math.round(n * 1000) / 1000).toFixed(3);
    const fmtDeg = (deg: number) =>
      `${(Math.round(deg * 10) / 10).toFixed(1)}°`;

    // 1. VERTEX MODE MEASUREMENTS
    if (editSubMode === "VERTEX") {
      const sel = Array.from(this.selectedClusters).filter((c) =>
        Boolean(this.clusters[c]),
      );
      if (sel.length === 1) {
        const p = worldCluster(sel[0]);
        useEditorStore.getState().setEditMeasurement({
          label: "VERTEX",
          value: `X:${p.x.toFixed(2)} Y:${p.y.toFixed(2)} Z:${p.z.toFixed(2)}`,
        });
        return;
      }

      if (sel.length === 2) {
        const p1 = worldCluster(sel[0]);
        const p2 = worldCluster(sel[1]);
        const diff = new THREE.Vector3().subVectors(p2, p1);
        const len = diff.length();
        const horiz = Math.hypot(diff.x, diff.z);
        const slopeDeg = THREE.MathUtils.radToDeg(
          Math.atan2(Math.abs(diff.y), horiz),
        );
        useEditorStore.getState().setEditMeasurement({
          label: "DIST / SLOPE",
          value: `${fmtNum(len)}  |  ${fmtDeg(slopeDeg)}`,
          subtext: "Length & Pitch from XZ",
        });
        return;
      }

      if (sel.length === 3) {
        const pts = sel.map(worldCluster);
        let apexIdx = 1;
        for (let i = 0; i < 3; i++) {
          const a = sel[i];
          const b = sel[(i + 1) % 3];
          const c = sel[(i + 2) % 3];
          const hasAB = this.edges.some(
            (e) => (e.a === a && e.b === b) || (e.a === b && e.b === a),
          );
          const hasAC = this.edges.some(
            (e) => (e.a === a && e.b === c) || (e.a === c && e.b === a),
          );
          if (hasAB && hasAC) {
            apexIdx = i;
            break;
          }
        }

        const vApex = pts[apexIdx];
        const v1 = pts[(apexIdx + 1) % 3];
        const v2 = pts[(apexIdx + 2) % 3];
        const d1 = new THREE.Vector3().subVectors(v1, vApex);
        const d2 = new THREE.Vector3().subVectors(v2, vApex);
        if (d1.length() > 1e-6 && d2.length() > 1e-6) {
          const angleDeg = THREE.MathUtils.radToDeg(d1.angleTo(d2));
          useEditorStore.getState().setEditMeasurement({
            label: "ANGLE",
            value: fmtDeg(angleDeg),
            subtext: `L1: ${fmtNum(d1.length())} | L2: ${fmtNum(d2.length())}`,
          });
          return;
        }
      }
    }

    // 2. EDGE MODE MEASUREMENTS
    if (editSubMode === "EDGE") {
      const selEdges = Array.from(this.selectedEdges);
      if (selEdges.length === 1) {
        const [a, b] = selEdges[0].split("_").map(Number);
        if (this.clusters[a] && this.clusters[b]) {
          const p1 = worldCluster(a);
          const p2 = worldCluster(b);
          const diff = new THREE.Vector3().subVectors(p2, p1);
          const len = diff.length();
          const horiz = Math.hypot(diff.x, diff.z);
          const slopeDeg = THREE.MathUtils.radToDeg(
            Math.atan2(Math.abs(diff.y), horiz),
          );
          useEditorStore.getState().setEditMeasurement({
            label: "EDGE",
            value: `L: ${fmtNum(len)}  |  ${fmtDeg(slopeDeg)}`,
            subtext: "Length & Wall Angle",
          });
          return;
        }
      }

      if (selEdges.length === 2) {
        const [a1, b1] = selEdges[0].split("_").map(Number);
        const [a2, b2] = selEdges[1].split("_").map(Number);
        if (
          this.clusters[a1] &&
          this.clusters[b1] &&
          this.clusters[a2] &&
          this.clusters[b2]
        ) {
          const shared =
            a1 === a2 || a1 === b2 ? a1 : b1 === a2 || b1 === b2 ? b1 : null;

          if (shared !== null) {
            const other1 = shared === a1 ? b1 : a1;
            const other2 = shared === a2 ? b2 : a2;
            const vApex = worldCluster(shared);
            const d1 = new THREE.Vector3().subVectors(
              worldCluster(other1),
              vApex,
            );
            const d2 = new THREE.Vector3().subVectors(
              worldCluster(other2),
              vApex,
            );
            if (d1.length() > 1e-6 && d2.length() > 1e-6) {
              const deg = THREE.MathUtils.radToDeg(d1.angleTo(d2));
              useEditorStore.getState().setEditMeasurement({
                label: "ANGLE",
                value: fmtDeg(deg),
                subtext: "Corner / Apex Angle",
              });
              return;
            }
          } else {
            const dir1 = new THREE.Vector3()
              .subVectors(worldCluster(b1), worldCluster(a1))
              .normalize();
            const dir2 = new THREE.Vector3()
              .subVectors(worldCluster(b2), worldCluster(a2))
              .normalize();
            if (dir1.y < 0) dir1.negate();
            if (dir2.y < 0) dir2.negate();
            const deg = THREE.MathUtils.radToDeg(dir1.angleTo(dir2));
            useEditorStore.getState().setEditMeasurement({
              label: "CONE ANGLE",
              value: fmtDeg(deg),
              subtext: "Between 2 Selected Edges",
            });
            return;
          }
        }
      }
    }

    // 3. FACE MODE MEASUREMENTS
    if (editSubMode === "FACE") {
      const selFaces = Array.from(this.selectedFaces).filter(
        (f) => f >= 0 && f < this.triCount,
      );
      if (selFaces.length >= 1) {
        const pos = mesh.geometry.getAttribute("position");
        const getFaceNormalAndArea = (fIdx: number) => {
          const p0 = new THREE.Vector3()
            .fromBufferAttribute(pos, fIdx * 3)
            .applyMatrix4(mesh.matrixWorld);
          const p1 = new THREE.Vector3()
            .fromBufferAttribute(pos, fIdx * 3 + 1)
            .applyMatrix4(mesh.matrixWorld);
          const p2 = new THREE.Vector3()
            .fromBufferAttribute(pos, fIdx * 3 + 2)
            .applyMatrix4(mesh.matrixWorld);
          const e1 = new THREE.Vector3().subVectors(p1, p0);
          const e2 = new THREE.Vector3().subVectors(p2, p0);
          const cross = new THREE.Vector3().crossVectors(e1, e2);
          const area = cross.length() * 0.5;
          const normal = cross.normalize();
          return { normal, area };
        };

        if (selFaces.length === 2) {
          const fA = getFaceNormalAndArea(selFaces[0]);
          const fB = getFaceNormalAndArea(selFaces[1]);
          const dihedral = THREE.MathUtils.radToDeg(
            fA.normal.angleTo(fB.normal),
          );
          useEditorStore.getState().setEditMeasurement({
            label: "FACE ANGLE",
            value: fmtDeg(dihedral),
            subtext: "Between 2 Faces",
          });
          return;
        }

        let totalArea = 0;
        const avgNorm = new THREE.Vector3();
        for (const fIdx of selFaces) {
          const { normal, area } = getFaceNormalAndArea(fIdx);
          totalArea += area;
          avgNorm.addScaledVector(normal, area);
        }
        if (avgNorm.lengthSq() > 1e-8) {
          avgNorm.normalize();
          const tiltDeg = THREE.MathUtils.radToDeg(
            Math.acos(THREE.MathUtils.clamp(Math.abs(avgNorm.y), 0, 1)),
          );
          useEditorStore.getState().setEditMeasurement({
            label: selFaces.length === 1 ? "FACE" : `${selFaces.length} FACES`,
            value: `Area: ${fmtNum(totalArea)}  |  Tilt: ${fmtDeg(tiltDeg)}`,
          });
          return;
        }
      }
    }

    useEditorStore.getState().setEditMeasurement(null);
  }

  // --- Gizmo Dragging (Object, Multi-Select, Pivot, and Edit Mode) ---

  private handleGizmoDraggingChanged = (event: { value: unknown }) => {
    const dragging = Boolean(event.value);
    this.isGizmoDragging = dragging;
    this.sm.orbitControls.enabled = !dragging;

    const { mode, selectedId, selectedIds, pivotMode } =
      useEditorStore.getState();

    if (dragging) {
      if (mode === "OBJECT") {
        if (selectedIds.length === 1 && pivotMode) {
          this.pivotStartWorld.copy(this.pivotHelper.position);
        } else if (selectedIds.length > 1) {
          this.proxyStartPos.copy(this.proxyGroup.position);
          this.proxyStartQuat.copy(this.proxyGroup.quaternion);
          this.proxyStartScale.copy(this.proxyGroup.scale);
          this.proxyChildStart.clear();
          for (const obj of this.sm.getTopLevelSelectedObjects()) {
            this.proxyChildStart.set(obj, {
              pos: obj.position.clone(),
              quat: obj.quaternion.clone(),
              scale: obj.scale.clone(),
            });
          }
        }
      } else if (mode === "EDIT") {
        const mesh = this.sm.getObjectById(selectedId);
        if (mesh instanceof THREE.Mesh) {
          this.editDragStartCentroid.copy(this.editGizmoProxy.position);
          this.editDragStartQuat.copy(this.editGizmoProxy.quaternion);
          this.editDragStartScale.copy(this.editGizmoProxy.scale);
          this.editDragInitialPositions.clear();
          for (const c of this.clusters) {
            this.editDragInitialPositions.set(c.id, c.position.clone());
          }
        }
      }
    } else {
      if (mode === "OBJECT" && selectedIds.length === 1 && pivotMode) {
        this.applyPivotMove();
      } else if (mode === "EDIT") {
        const mesh = this.sm.getObjectById(selectedId);
        if (
          mesh instanceof THREE.Mesh &&
          this.getEffectiveSelectedClusters().size > 0
        ) {
          this.detachPrimitiveParams(mesh);
        }
      }
      this.sm.syncSelectedTransform();
      this.sm.pushHistory();
      this.refreshHelpers();
    }
  };

  private handleGizmoObjectChange = () => {
    if (!this.isGizmoDragging) return;
    const { mode, selectedId, selectedIds } = useEditorStore.getState();

    if (mode === "OBJECT" && selectedIds.length > 1) {
      const deltaPos = new THREE.Vector3().subVectors(
        this.proxyGroup.position,
        this.proxyStartPos,
      );
      const deltaQuat = this.proxyGroup.quaternion
        .clone()
        .multiply(this.proxyStartQuat.clone().invert());
      const scaleFactor = new THREE.Vector3(
        this.proxyGroup.scale.x / (this.proxyStartScale.x || 1),
        this.proxyGroup.scale.y / (this.proxyStartScale.y || 1),
        this.proxyGroup.scale.z / (this.proxyStartScale.z || 1),
      );

      for (const [obj, init] of this.proxyChildStart.entries()) {
        const offset = init.pos.clone().sub(this.proxyStartPos);
        offset.multiply(scaleFactor).applyQuaternion(deltaQuat);
        obj.position.copy(this.proxyStartPos).add(deltaPos).add(offset);
        obj.quaternion.copy(deltaQuat).multiply(init.quat);
        obj.scale.copy(init.scale).multiply(scaleFactor);
      }
      return;
    }

    if (mode === "EDIT") {
      const mesh = this.sm.getObjectById(selectedId);
      if (mesh instanceof THREE.Mesh) {
        this.applyEditGizmoTransform(mesh);
      }
    }
  };

  private applyPivotMove() {
    const id = useEditorStore.getState().selectedId;
    const obj = this.sm.getObjectById(id);
    if (!obj) return;

    const worldDelta = new THREE.Vector3().subVectors(
      this.pivotHelper.position,
      this.pivotStartWorld,
    );
    if (worldDelta.lengthSq() < 1e-8) return;

    obj.updateWorldMatrix(true, false);
    const invWorld = obj.matrixWorld.clone().invert();
    const localZero = new THREE.Vector3(0, 0, 0).applyMatrix4(invWorld);
    const localTarget = worldDelta.clone().applyMatrix4(invWorld);
    const localOffset = localTarget.sub(localZero);

    if (obj instanceof THREE.Mesh) {
      obj.geometry.translate(-localOffset.x, -localOffset.y, -localOffset.z);
    } else {
      for (const child of obj.children) {
        child.position.sub(localOffset);
      }
    }

    const parent = obj.parent || this.sm.assetRoot;
    const nextWorldPos = new THREE.Vector3();
    obj.getWorldPosition(nextWorldPos).add(worldDelta);
    obj.position.copy(parent.worldToLocal(nextWorldPos));
  }

  private computeFalloffWeight(
    dist: number,
    radius: number,
    falloff: ProportionalFalloff,
  ): number {
    if (dist <= 1e-6) return 1;
    if (dist >= radius) return 0;
    const t = 1 - dist / radius;
    if (falloff === "LINEAR") return t;
    if (falloff === "SHARP") return t * t;
    return t * t * (3 - 2 * t);
  }

  private applyEditGizmoTransform(mesh: THREE.Mesh) {
    const {
      mirrorX,
      proportionalEnabled,
      proportionalRadius,
      proportionalFalloff,
    } = useEditorStore.getState();

    const activeSet = this.getEffectiveSelectedClusters();
    if (activeSet.size === 0) return;

    mesh.updateWorldMatrix(true, false);
    const invWorld = mesh.matrixWorld.clone().invert();

    const deltaWorldPos = new THREE.Vector3().subVectors(
      this.editGizmoProxy.position,
      this.editDragStartCentroid,
    );
    const deltaQuat = this.editGizmoProxy.quaternion
      .clone()
      .multiply(this.editDragStartQuat.clone().invert());
    const scaleFactor = new THREE.Vector3(
      this.editGizmoProxy.scale.x / (this.editDragStartScale.x || 1),
      this.editGizmoProxy.scale.y / (this.editDragStartScale.y || 1),
      this.editGizmoProxy.scale.z / (this.editDragStartScale.z || 1),
    );

    const posAttr = mesh.geometry.getAttribute(
      "position",
    ) as THREE.BufferAttribute;

    const worldInitMap = new Map<number, THREE.Vector3>();
    for (const [cid, localPos] of this.editDragInitialPositions.entries()) {
      worldInitMap.set(cid, localPos.clone().applyMatrix4(mesh.matrixWorld));
    }

    const activeWorldPts = Array.from(activeSet)
      .map((cid) => worldInitMap.get(cid))
      .filter((v): v is THREE.Vector3 => Boolean(v));

    const movedLocalTargets = new Map<number, THREE.Vector3>();

    for (let cid = 0; cid < this.clusters.length; cid++) {
      const wInit = worldInitMap.get(cid);
      if (!wInit) continue;

      let weight = 0;
      if (activeSet.has(cid)) {
        weight = 1;
      } else if (proportionalEnabled) {
        let minDist = Infinity;
        for (const ap of activeWorldPts) {
          const d = wInit.distanceTo(ap);
          if (d < minDist) minDist = d;
        }
        weight = this.computeFalloffWeight(
          minDist,
          proportionalRadius,
          proportionalFalloff,
        );
      }

      if (weight <= 0) {
        const origLocal = this.editDragInitialPositions.get(cid)!;
        movedLocalTargets.set(cid, origLocal.clone());
        continue;
      }

      const rel = wInit.clone().sub(this.editDragStartCentroid);
      rel.multiply(scaleFactor).applyQuaternion(deltaQuat);
      const fullTransformed = this.editDragStartCentroid
        .clone()
        .add(deltaWorldPos)
        .add(rel);
      const blendedWorld = wInit.clone().lerp(fullTransformed, weight);
      const nextLocal = blendedWorld.applyMatrix4(invWorld);
      movedLocalTargets.set(cid, nextLocal);
    }

    if (mirrorX) {
      for (const cid of activeSet) {
        const orig = this.editDragInitialPositions.get(cid);
        const moved = movedLocalTargets.get(cid);
        if (!orig || !moved) continue;
        if (Math.abs(orig.x) < 1e-4) {
          moved.x = 0;
          continue;
        }
        let mirrorCid = -1;
        let bestDist = 1e-3;
        for (let other = 0; other < this.clusters.length; other++) {
          if (other === cid) continue;
          const oPos = this.editDragInitialPositions.get(other)!;
          const d = Math.hypot(
            oPos.x + orig.x,
            oPos.y - orig.y,
            oPos.z - orig.z,
          );
          if (d < bestDist) {
            bestDist = d;
            mirrorCid = other;
          }
        }
        if (mirrorCid !== -1 && !activeSet.has(mirrorCid)) {
          movedLocalTargets.set(
            mirrorCid,
            new THREE.Vector3(-moved.x, moved.y, moved.z),
          );
        }
      }
    }

    for (let cid = 0; cid < this.clusters.length; cid++) {
      const nextLocal = movedLocalTargets.get(cid);
      if (!nextLocal) continue;
      this.clusters[cid].position.copy(nextLocal);
      for (const vi of this.clusters[cid].indices) {
        posAttr.setXYZ(vi, nextLocal.x, nextLocal.y, nextLocal.z);
      }
    }

    posAttr.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
    mesh.geometry.computeBoundingBox();
    mesh.geometry.computeBoundingSphere();

    this.rebuildEditVisuals(mesh);
    this.updateEditMeasurement(mesh);
  }

  // --- Pointer Picking & Marquee Box Select ---

  private updateRaycaster(clientX: number, clientY: number) {
    const rect = this.sm.renderer.domElement.getBoundingClientRect();
    this.pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.sm.camera);
  }

  private isWorldPointVisible(
    worldPt: THREE.Vector3,
    targetMesh: THREE.Mesh,
  ): boolean {
    if (useEditorStore.getState().xrayVertices) return true;
    const camPos = new THREE.Vector3();
    this.sm.camera.getWorldPosition(camPos);
    const dir = new THREE.Vector3().subVectors(worldPt, camPos);
    const dist = dir.length();
    if (dist < 1e-5) return true;
    dir.normalize();

    const occRay = new THREE.Raycaster(camPos, dir, 0.01, dist - 0.015);
    const hits = occRay.intersectObject(targetMesh, false);
    return hits.length === 0;
  }

  private handlePointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    if (this.sm.transformControls.dragging) return;

    if (e.shiftKey) {
      this.boxDrag = {
        active: true,
        startX: e.clientX,
        startY: e.clientY,
        additive: true,
      };
      this.sm.orbitControls.enabled = false;
    }

    this.updateRaycaster(e.clientX, e.clientY);
    const { mode, editSubMode, selectedId } = useEditorStore.getState();

    const gizmoObj = (
      this.sm.transformControls as unknown as { _gizmo?: THREE.Object3D }
    )._gizmo;
    if (gizmoObj && this.sm.transformControls.object && !e.shiftKey) {
      const gizmoHits = this.raycaster.intersectObject(gizmoObj, true);
      if (gizmoHits.length > 0) return;
    }

    if (mode === "OBJECT") {
      const meshes = this.sm.getAllMeshes();
      const hits = this.raycaster.intersectObjects(meshes, false);
      if (hits.length > 0) {
        let obj: THREE.Object3D | null = hits[0].object;
        while (obj && obj.parent && obj.parent !== this.sm.assetRoot) {
          obj = obj.parent;
        }
        const hitId = obj?.userData?.id as string | undefined;
        if (hitId) {
          if (e.shiftKey) {
            this.sm.toggleSelectObject(hitId);
          } else {
            this.sm.selectObject(hitId);
          }
          this.refreshHelpers();
        }
      } else if (!e.shiftKey) {
        this.sm.selectObject(null);
        this.refreshHelpers();
      }
      return;
    }

    if (mode === "EDIT") {
      const mesh = this.sm.getObjectById(selectedId);
      if (!(mesh instanceof THREE.Mesh)) return;
      mesh.updateWorldMatrix(true, false);

      if (editSubMode === "VERTEX") {
        let bestCid = -1;
        let bestScreenDist = 18;
        const rect = this.sm.renderer.domElement.getBoundingClientRect();
        const wp = new THREE.Vector3();

        for (const c of this.clusters) {
          wp.copy(c.position).applyMatrix4(mesh.matrixWorld);
          if (!this.isWorldPointVisible(wp, mesh)) continue;

          const proj = wp.clone().project(this.sm.camera);
          if (proj.z > 1) continue;
          const sx = (proj.x + 1) * 0.5 * rect.width + rect.left;
          const sy = (-proj.y + 1) * 0.5 * rect.height + rect.top;
          const d = Math.hypot(sx - e.clientX, sy - e.clientY);
          if (d < bestScreenDist) {
            bestScreenDist = d;
            bestCid = c.id;
          }
        }

        if (bestCid !== -1) {
          if (!e.shiftKey) this.selectedClusters.clear();
          if (this.selectedClusters.has(bestCid) && e.shiftKey) {
            this.selectedClusters.delete(bestCid);
          } else {
            this.selectedClusters.add(bestCid);
          }
          this.rebuildEditVisuals(mesh);
          this.attachEditGizmo(mesh);
          this.updateEditMeasurement(mesh);
        } else if (!e.shiftKey) {
          this.selectedClusters.clear();
          this.rebuildEditVisuals(mesh);
          this.attachEditGizmo(mesh);
          this.updateEditMeasurement(mesh);
        }
        return;
      }

      if (editSubMode === "EDGE") {
        let bestEdge: string | null = null;
        let bestDist = 14;
        const rect = this.sm.renderer.domElement.getBoundingClientRect();
        const wa = new THREE.Vector3();
        const wb = new THREE.Vector3();
        const mid = new THREE.Vector3();

        for (const edge of this.edges) {
          wa.copy(this.clusters[edge.a].position).applyMatrix4(
            mesh.matrixWorld,
          );
          wb.copy(this.clusters[edge.b].position).applyMatrix4(
            mesh.matrixWorld,
          );
          mid.addVectors(wa, wb).multiplyScalar(0.5);
          if (!this.isWorldPointVisible(mid, mesh)) continue;

          const pa = wa.project(this.sm.camera);
          const pb = wb.project(this.sm.camera);
          const ax = (pa.x + 1) * 0.5 * rect.width + rect.left;
          const ay = (-pa.y + 1) * 0.5 * rect.height + rect.top;
          const bx = (pb.x + 1) * 0.5 * rect.width + rect.left;
          const by = (-pb.y + 1) * 0.5 * rect.height + rect.top;

          const d = this.pointToSegmentDist(
            e.clientX,
            e.clientY,
            ax,
            ay,
            bx,
            by,
          );
          if (d < bestDist) {
            bestDist = d;
            bestEdge = edge.key;
          }
        }

        if (bestEdge) {
          if (!e.shiftKey) this.selectedEdges.clear();
          if (this.selectedEdges.has(bestEdge) && e.shiftKey) {
            this.selectedEdges.delete(bestEdge);
          } else {
            this.selectedEdges.add(bestEdge);
          }
          this.rebuildEditVisuals(mesh);
          this.attachEditGizmo(mesh);
          this.updateEditMeasurement(mesh);
        } else if (!e.shiftKey) {
          this.selectedEdges.clear();
          this.rebuildEditVisuals(mesh);
          this.attachEditGizmo(mesh);
          this.updateEditMeasurement(mesh);
        }
        return;
      }

      if (editSubMode === "FACE") {
        const hits = this.raycaster.intersectObject(mesh, false);
        if (
          hits.length > 0 &&
          hits[0].faceIndex !== undefined &&
          hits[0].faceIndex !== null
        ) {
          const fIdx = hits[0].faceIndex;
          if (!e.shiftKey) this.selectedFaces.clear();
          if (this.selectedFaces.has(fIdx) && e.shiftKey) {
            this.selectedFaces.delete(fIdx);
          } else {
            this.selectedFaces.add(fIdx);
          }
          this.rebuildEditVisuals(mesh);
          this.attachEditGizmo(mesh);
          this.updateEditMeasurement(mesh);
        } else if (!e.shiftKey) {
          this.selectedFaces.clear();
          this.rebuildEditVisuals(mesh);
          this.attachEditGizmo(mesh);
          this.updateEditMeasurement(mesh);
        }
      }
    }
  };

  private handlePointerMove = (e: PointerEvent) => {
    if (!this.boxDrag.active || !this.marqueeEl) return;
    const { startX, startY } = this.boxDrag;
    const dist = Math.hypot(e.clientX - startX, e.clientY - startY);
    if (dist > 6) {
      this.marqueeEl.style.display = "block";
      this.marqueeEl.style.left = `${Math.min(startX, e.clientX)}px`;
      this.marqueeEl.style.top = `${Math.min(startY, e.clientY)}px`;
      this.marqueeEl.style.width = `${Math.abs(e.clientX - startX)}px`;
      this.marqueeEl.style.height = `${Math.abs(e.clientY - startY)}px`;
    }
  };

  private handlePointerUp = (e: PointerEvent) => {
    if (!this.boxDrag.active) return;
    const { startX, startY } = this.boxDrag;
    this.boxDrag.active = false;
    this.sm.orbitControls.enabled = true;
    if (this.marqueeEl) this.marqueeEl.style.display = "none";

    if (Math.hypot(e.clientX - startX, e.clientY - startY) > 6) {
      this.executeMarqueeSelect(startX, startY, e.clientX, e.clientY);
    }
  };

  private executeMarqueeSelect(x1: number, y1: number, x2: number, y2: number) {
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2);
    const maxY = Math.max(y1, y2);

    const rect = this.sm.renderer.domElement.getBoundingClientRect();
    const { mode, editSubMode, selectedId, selectedIds } =
      useEditorStore.getState();

    const inBox = (wp: THREE.Vector3) => {
      const proj = wp.clone().project(this.sm.camera);
      if (proj.z > 1) return false;
      const sx = (proj.x + 1) * 0.5 * rect.width + rect.left;
      const sy = (-proj.y + 1) * 0.5 * rect.height + rect.top;
      return sx >= minX && sx <= maxX && sy >= minY && sy <= maxY;
    };

    if (mode === "OBJECT") {
      const next = new Set(selectedIds);
      const wp = new THREE.Vector3();
      for (const mesh of this.sm.getAllMeshes()) {
        mesh.updateWorldMatrix(true, false);
        mesh.getWorldPosition(wp);
        if (inBox(wp)) {
          let top: THREE.Object3D = mesh;
          while (top.parent && top.parent !== this.sm.assetRoot) {
            top = top.parent;
          }
          if (top.userData.id) next.add(top.userData.id);
        }
      }
      this.sm.selectMultiple(Array.from(next));
      this.refreshHelpers();
      return;
    }

    if (mode === "EDIT") {
      const mesh = this.sm.getObjectById(selectedId);
      if (!(mesh instanceof THREE.Mesh)) return;
      mesh.updateWorldMatrix(true, false);
      const wp = new THREE.Vector3();

      if (editSubMode === "VERTEX") {
        for (const c of this.clusters) {
          wp.copy(c.position).applyMatrix4(mesh.matrixWorld);
          if (inBox(wp) && this.isWorldPointVisible(wp, mesh)) {
            this.selectedClusters.add(c.id);
          }
        }
      } else if (editSubMode === "EDGE") {
        const wa = new THREE.Vector3();
        const wb = new THREE.Vector3();
        for (const edge of this.edges) {
          wa.copy(this.clusters[edge.a].position).applyMatrix4(
            mesh.matrixWorld,
          );
          wb.copy(this.clusters[edge.b].position).applyMatrix4(
            mesh.matrixWorld,
          );
          wp.addVectors(wa, wb).multiplyScalar(0.5);
          if (inBox(wp) && this.isWorldPointVisible(wp, mesh)) {
            this.selectedEdges.add(edge.key);
          }
        }
      } else if (editSubMode === "FACE") {
        const pos = mesh.geometry.getAttribute("position");
        const v0 = new THREE.Vector3();
        const v1 = new THREE.Vector3();
        const v2 = new THREE.Vector3();
        for (let f = 0; f < this.triCount; f++) {
          v0.fromBufferAttribute(pos, f * 3).applyMatrix4(mesh.matrixWorld);
          v1.fromBufferAttribute(pos, f * 3 + 1).applyMatrix4(mesh.matrixWorld);
          v2.fromBufferAttribute(pos, f * 3 + 2).applyMatrix4(mesh.matrixWorld);
          wp.copy(v0).add(v1).add(v2).divideScalar(3);
          if (inBox(wp) && this.isWorldPointVisible(wp, mesh)) {
            this.selectedFaces.add(f);
          }
        }
      }

      this.rebuildEditVisuals(mesh);
      this.attachEditGizmo(mesh);
      this.updateEditMeasurement(mesh);
    }
  }

  private pointToSegmentDist(
    px: number,
    py: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): number {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
    const t = Math.max(
      0,
      Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq),
    );
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  // --- Wheel & Keyboard Shortcuts (O, Alt+Scroll, Arrows, 1/2/3) ---

  private handleWheel = (e: WheelEvent) => {
    const {
      mode,
      proportionalEnabled,
      proportionalRadius,
      setProportionalRadius,
    } = useEditorStore.getState();
    if (mode === "EDIT" && proportionalEnabled && e.altKey) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.1 : 0.9;
      setProportionalRadius(proportionalRadius * factor);
    }
  };

  private handleKeyDown = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    const state = useEditorStore.getState();

    if (e.key.toLowerCase() === "o" && state.mode === "EDIT") {
      state.setProportionalEnabled(!state.proportionalEnabled);
      return;
    }

    if (state.mode === "EDIT" && !e.ctrlKey && !e.metaKey) {
      const subMap: Record<string, EditSubMode> = {
        "1": "VERTEX",
        "2": "EDGE",
        "3": "FACE",
      };
      if (subMap[e.key]) {
        state.setEditSubMode(subMap[e.key]);
        return;
      }
    }

    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
      const step = e.shiftKey ? 0.01 : state.nudgeStep;
      const delta = new THREE.Vector3();
      if (e.key === "ArrowLeft") delta.x = -step;
      if (e.key === "ArrowRight") delta.x = step;
      if (e.key === "ArrowUp") {
        if (e.ctrlKey || e.metaKey) delta.z = -step;
        else delta.y = step;
      }
      if (e.key === "ArrowDown") {
        if (e.ctrlKey || e.metaKey) delta.z = step;
        else delta.y = -step;
      }

      if (state.mode === "OBJECT" && state.selectedIds.length > 0) {
        e.preventDefault();
        for (const obj of this.sm.getTopLevelSelectedObjects()) {
          obj.position.add(delta);
        }
        this.sm.syncSelectedTransform();
        this.sm.pushHistory();
        this.refreshHelpers();
      } else if (state.mode === "EDIT") {
        const mesh = this.sm.getObjectById(state.selectedId);
        if (
          mesh instanceof THREE.Mesh &&
          this.getEffectiveSelectedClusters().size > 0
        ) {
          e.preventDefault();
          this.editDragStartCentroid.copy(this.editGizmoProxy.position);
          this.editDragStartQuat.identity();
          this.editDragStartScale.set(1, 1, 1);
          this.editDragInitialPositions.clear();
          for (const c of this.clusters) {
            this.editDragInitialPositions.set(c.id, c.position.clone());
          }
          this.editGizmoProxy.position.add(delta);
          this.applyEditGizmoTransform(mesh);
          this.detachPrimitiveParams(mesh);
          this.sm.syncSelectedTransform();
          this.sm.pushHistory();
        }
      }
    }
  };

  // --- Box Modeling Operations (Slice, Extrude, Flat/Smooth Subdivide) ---

  public sliceSelectedMeshAxis(axis: "x" | "y" | "z") {
    const { mode, selectedId } = useEditorStore.getState();
    if (mode !== "EDIT") return;
    const mesh = this.sm.getObjectById(selectedId);
    if (!(mesh instanceof THREE.Mesh)) return;

    const geom = mesh.geometry;
    geom.computeBoundingBox();
    if (!geom.boundingBox) return;

    const cutVal =
      (geom.boundingBox.min[axis] + geom.boundingBox.max[axis]) * 0.5;
    const pos = geom.getAttribute("position");
    const col = geom.getAttribute("color");

    const newPos: number[] = [];
    const newCol: number[] = [];

    const pushVert = (v: THREE.Vector3, c: THREE.Color) => {
      newPos.push(v.x, v.y, v.z);
      newCol.push(c.r, c.g, c.b);
    };

    const getV = (i: number) => new THREE.Vector3().fromBufferAttribute(pos, i);
    const getC = (i: number) =>
      col
        ? new THREE.Color().fromBufferAttribute(col, i)
        : new THREE.Color("#e4e4e7");

    for (let t = 0; t < Math.floor(pos.count / 3); t++) {
      const verts = [getV(t * 3), getV(t * 3 + 1), getV(t * 3 + 2)];
      const cols = [getC(t * 3), getC(t * 3 + 1), getC(t * 3 + 2)];
      const side = verts.map((v) => v[axis] - cutVal);

      const posSide: number[] = [];
      const negSide: number[] = [];
      for (let i = 0; i < 3; i++) {
        if (side[i] >= 0) posSide.push(i);
        else negSide.push(i);
      }

      if (posSide.length === 3 || negSide.length === 3) {
        pushVert(verts[0], cols[0]);
        pushVert(verts[1], cols[1]);
        pushVert(verts[2], cols[2]);
        continue;
      }

      const loneIdx = posSide.length === 1 ? posSide[0] : negSide[0];
      const nextIdx = (loneIdx + 1) % 3;
      const prevIdx = (loneIdx + 2) % 3;

      const t1 = side[loneIdx] / (side[loneIdx] - side[nextIdx]);
      const t2 = side[loneIdx] / (side[loneIdx] - side[prevIdx]);

      const m1 = verts[loneIdx].clone().lerp(verts[nextIdx], t1);
      const m2 = verts[loneIdx].clone().lerp(verts[prevIdx], t2);
      const c1 = cols[loneIdx].clone().lerp(cols[nextIdx], t1);
      const c2 = cols[loneIdx].clone().lerp(cols[prevIdx], t2);

      pushVert(verts[loneIdx], cols[loneIdx]);
      pushVert(m1, c1);
      pushVert(m2, c2);

      pushVert(m1, c1);
      pushVert(verts[nextIdx], cols[nextIdx]);
      pushVert(verts[prevIdx], cols[prevIdx]);

      pushVert(m1, c1);
      pushVert(verts[prevIdx], cols[prevIdx]);
      pushVert(m2, c2);
    }

    const nextGeom = new THREE.BufferGeometry();
    nextGeom.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(newPos, 3),
    );
    nextGeom.setAttribute("color", new THREE.Float32BufferAttribute(newCol, 3));
    nextGeom.computeVertexNormals();

    mesh.geometry.dispose();
    mesh.geometry = nextGeom;
    this.detachPrimitiveParams(mesh);

    this.selectedClusters.clear();
    this.selectedEdges.clear();
    this.selectedFaces.clear();
    this.sm.syncSelectedTransform();
    this.sm.pushHistory();
    this.refreshHelpers();
  }

  public extrudeSelectedFaces(distance = 0.25) {
    const { mode, selectedId } = useEditorStore.getState();
    if (mode !== "EDIT" || this.selectedFaces.size === 0) return;
    const mesh = this.sm.getObjectById(selectedId);
    if (!(mesh instanceof THREE.Mesh)) return;

    const pos = mesh.geometry.getAttribute("position");
    const col = mesh.geometry.getAttribute("color");

    const avgNormal = new THREE.Vector3();
    for (const fIdx of this.selectedFaces) {
      if (fIdx < 0 || fIdx >= this.triCount) continue;
      const p0 = new THREE.Vector3().fromBufferAttribute(pos, fIdx * 3);
      const p1 = new THREE.Vector3().fromBufferAttribute(pos, fIdx * 3 + 1);
      const p2 = new THREE.Vector3().fromBufferAttribute(pos, fIdx * 3 + 2);
      const n = new THREE.Vector3()
        .subVectors(p1, p0)
        .cross(new THREE.Vector3().subVectors(p2, p0));
      avgNormal.add(n);
    }
    if (avgNormal.lengthSq() < 1e-8) avgNormal.set(0, 1, 0);
    else avgNormal.normalize();

    const offset = avgNormal.multiplyScalar(distance);

    const newPos: number[] = [];
    const newCol: number[] = [];
    const nextSelectedFaces = new Set<number>();

    const pushTri = (
      a: THREE.Vector3,
      b: THREE.Vector3,
      c: THREE.Vector3,
      ca: THREE.Color,
      cb: THREE.Color,
      cc: THREE.Color,
    ) => {
      newPos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      newCol.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
    };

    const directedEdges = new Map<
      string,
      {
        a: THREE.Vector3;
        b: THREE.Vector3;
        ca: THREE.Color;
        cb: THREE.Color;
        count: number;
      }
    >();
    const vKey = (v: THREE.Vector3) =>
      `${Math.round(v.x * 10000)}_${Math.round(v.y * 10000)}_${Math.round(v.z * 10000)}`;

    for (let f = 0; f < this.triCount; f++) {
      const v0 = new THREE.Vector3().fromBufferAttribute(pos, f * 3);
      const v1 = new THREE.Vector3().fromBufferAttribute(pos, f * 3 + 1);
      const v2 = new THREE.Vector3().fromBufferAttribute(pos, f * 3 + 2);
      const c0 = col
        ? new THREE.Color().fromBufferAttribute(col, f * 3)
        : new THREE.Color("#e4e4e7");
      const c1 = col
        ? new THREE.Color().fromBufferAttribute(col, f * 3 + 1)
        : new THREE.Color("#e4e4e7");
      const c2 = col
        ? new THREE.Color().fromBufferAttribute(col, f * 3 + 2)
        : new THREE.Color("#e4e4e7");

      if (!this.selectedFaces.has(f)) {
        pushTri(v0, v1, v2, c0, c1, c2);
        continue;
      }

      const capIdx = Math.floor(newPos.length / 9);
      nextSelectedFaces.add(capIdx);
      pushTri(
        v0.clone().add(offset),
        v1.clone().add(offset),
        v2.clone().add(offset),
        c0,
        c1,
        c2,
      );

      const triEdges: [
        THREE.Vector3,
        THREE.Vector3,
        THREE.Color,
        THREE.Color,
      ][] = [
        [v0, v1, c0, c1],
        [v1, v2, c1, c2],
        [v2, v0, c2, c0],
      ];
      for (const [ea, eb, eca, ecb] of triEdges) {
        const kA = vKey(ea);
        const kB = vKey(eb);
        const undirected = kA < kB ? `${kA}|${kB}` : `${kB}|${kA}`;
        const existing = directedEdges.get(undirected);
        if (existing) {
          existing.count += 1;
        } else {
          directedEdges.set(undirected, {
            a: ea,
            b: eb,
            ca: eca,
            cb: ecb,
            count: 1,
          });
        }
      }
    }

    for (const edge of directedEdges.values()) {
      if (edge.count !== 1) continue;
      const topA = edge.a.clone().add(offset);
      const topB = edge.b.clone().add(offset);
      pushTri(edge.a, edge.b, topB, edge.ca, edge.cb, edge.cb);
      pushTri(edge.a, topB, topA, edge.ca, edge.cb, edge.ca);
    }

    const nextGeom = new THREE.BufferGeometry();
    nextGeom.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(newPos, 3),
    );
    nextGeom.setAttribute("color", new THREE.Float32BufferAttribute(newCol, 3));
    nextGeom.computeVertexNormals();

    mesh.geometry.dispose();
    mesh.geometry = nextGeom;
    this.detachPrimitiveParams(mesh);

    this.selectedFaces = nextSelectedFaces;
    this.sm.syncSelectedTransform();
    this.sm.pushHistory();
    this.refreshHelpers();
  }

  public subdivideSelectedMesh() {
    this.subdivideInternal(false);
  }

  public smoothSubdivideSelectedMesh() {
    this.subdivideInternal(true);
  }

  private subdivideInternal(smooth: boolean) {
    const { mode, selectedId } = useEditorStore.getState();
    if (mode !== "EDIT") return;
    const mesh = this.sm.getObjectById(selectedId);
    if (!(mesh instanceof THREE.Mesh)) return;

    const pos = mesh.geometry.getAttribute("position");
    const col = mesh.geometry.getAttribute("color");

    const smoothPositions = new Map<number, THREE.Vector3>();
    if (smooth) {
      const adj = new Map<number, Set<number>>();
      for (let i = 0; i < this.clusters.length; i++) adj.set(i, new Set());
      for (const e of this.edges) {
        adj.get(e.a)?.add(e.b);
        adj.get(e.b)?.add(e.a);
      }
      for (const c of this.clusters) {
        const neighbors = Array.from(adj.get(c.id) || []);
        if (neighbors.length === 0) {
          smoothPositions.set(c.id, c.position.clone());
          continue;
        }
        const avg = new THREE.Vector3();
        for (const nId of neighbors) avg.add(this.clusters[nId].position);
        avg.divideScalar(neighbors.length);
        smoothPositions.set(c.id, c.position.clone().lerp(avg, 0.45));
      }
    }

    const getVertPos = (vi: number) => {
      if (smooth) {
        const cid = this.findClusterByVertexIndex(vi, pos);
        if (cid !== -1 && smoothPositions.has(cid)) {
          return smoothPositions.get(cid)!.clone();
        }
      }
      return new THREE.Vector3().fromBufferAttribute(pos, vi);
    };

    const newPos: number[] = [];
    const newCol: number[] = [];

    const pushTri = (
      a: THREE.Vector3,
      b: THREE.Vector3,
      c: THREE.Vector3,
      ca: THREE.Color,
      cb: THREE.Color,
      cc: THREE.Color,
    ) => {
      newPos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      newCol.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
    };

    for (let f = 0; f < this.triCount; f++) {
      const v0 = getVertPos(f * 3);
      const v1 = getVertPos(f * 3 + 1);
      const v2 = getVertPos(f * 3 + 2);

      const c0 = col
        ? new THREE.Color().fromBufferAttribute(col, f * 3)
        : new THREE.Color("#e4e4e7");
      const c1 = col
        ? new THREE.Color().fromBufferAttribute(col, f * 3 + 1)
        : new THREE.Color("#e4e4e7");
      const c2 = col
        ? new THREE.Color().fromBufferAttribute(col, f * 3 + 2)
        : new THREE.Color("#e4e4e7");

      const m01 = v0.clone().add(v1).multiplyScalar(0.5);
      const m12 = v1.clone().add(v2).multiplyScalar(0.5);
      const m20 = v2.clone().add(v0).multiplyScalar(0.5);

      const cm01 = c0.clone().lerp(c1, 0.5);
      const cm12 = c1.clone().lerp(c2, 0.5);
      const cm20 = c2.clone().lerp(c0, 0.5);

      pushTri(v0, m01, m20, c0, cm01, cm20);
      pushTri(m01, v1, m12, cm01, c1, cm12);
      pushTri(m20, m12, v2, cm20, cm12, c2);
      pushTri(m01, m12, m20, cm01, cm12, cm20);
    }

    const nextGeom = new THREE.BufferGeometry();
    nextGeom.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(newPos, 3),
    );
    nextGeom.setAttribute("color", new THREE.Float32BufferAttribute(newCol, 3));
    nextGeom.computeVertexNormals();

    mesh.geometry.dispose();
    mesh.geometry = nextGeom;
    this.detachPrimitiveParams(mesh);

    this.selectedClusters.clear();
    this.selectedEdges.clear();
    this.selectedFaces.clear();
    this.sm.syncSelectedTransform();
    this.sm.pushHistory();
    this.refreshHelpers();
  }
}
