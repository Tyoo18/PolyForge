import * as THREE from "three";
import { SceneManager } from "./SceneManager";
import { GeometryEditor, type QuadEdge } from "./GeometryEditor";
import { ColorManager } from "./ColorManager";
import { useEditorStore } from "../store/useEditorStore";

const vMatch = (a: THREE.Vector3, b: THREE.Vector3) => a.distanceTo(b) < 1e-4;
const edgeMatch = (e1: QuadEdge, e2: QuadEdge) =>
  (vMatch(e1.a, e2.a) && vMatch(e1.b, e2.b)) ||
  (vMatch(e1.a, e2.b) && vMatch(e1.b, e2.a));

export class InteractionManager {
  private sceneManager: SceneManager;
  private domElement: HTMLElement;
  private raycaster = new THREE.Raycaster();

  // Edit Mode Selection State (mesh-local coordinates)
  private selectedVerticesLocal: THREE.Vector3[] = [];
  private selectedEdgesLocal: QuadEdge[] = [];
  private selectedFaceTris: number[] = [];

  // Visual Helpers
  private helperRoot = new THREE.Group();
  private vertexHandles: THREE.Mesh[] = [];
  private edgePickCylinders: THREE.Mesh[] = [];
  private selectionBoxes: THREE.BoxHelper[] = [];
  private editPivotDummy = new THREE.Object3D();
  private objectPivotDummy = new THREE.Object3D();

  // Gizmo Drag Tracking
  private isDraggingGizmo = false;
  private shiftHidden = false;
  private dragStartGizmoMatrix = new THREE.Matrix4();
  private dragStartTargetPoints: THREE.Vector3[] = [];
  private dragStartVertsSnapshot: THREE.Vector3[] = [];
  private dragStartEdgesSnapshot: QuadEdge[] = [];
  private dragBasePositions: Float32Array | null = null;

  // Pointer & Marquee Box-Select State
  private pointerDownPos = new THREE.Vector2();
  private isMarqueeDragging = false;
  private marqueeEl: HTMLDivElement | null = null;

  constructor(sceneManager: SceneManager, _container?: HTMLElement) {
    this.sceneManager = sceneManager;
    this.domElement = sceneManager.renderer.domElement;

    this.helperRoot.name = "InteractionHelpers";
    this.sceneManager.helperGroup.add(this.helperRoot);
    this.sceneManager.helperGroup.add(this.editPivotDummy);
    this.sceneManager.helperGroup.add(this.objectPivotDummy);

    this.createMarqueeOverlay();
    this.bindGizmoEvents();
    this.bindPointerEvents();
  }

  private createMarqueeOverlay() {
    const parent = this.domElement.parentElement;
    if (!parent) return;
    if (getComputedStyle(parent).position === "static") {
      parent.style.position = "relative";
    }
    const el = document.createElement("div");
    el.style.position = "absolute";
    el.style.border = "1px dashed #f97316";
    el.style.backgroundColor = "rgba(249, 115, 22, 0.14)";
    el.style.pointerEvents = "none";
    el.style.display = "none";
    el.style.zIndex = "20";
    parent.appendChild(el);
    this.marqueeEl = el;
  }

  public dispose() {
    this.domElement.removeEventListener("pointerdown", this.onPointerDown);
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerUp);
    this.clearHelpers();
    this.sceneManager.helperGroup.remove(this.helperRoot);
    this.sceneManager.helperGroup.remove(this.editPivotDummy);
    this.sceneManager.helperGroup.remove(this.objectPivotDummy);
    this.marqueeEl?.remove();
  }

  public setShiftHideGizmo(hidden: boolean) {
    if (this.shiftHidden === hidden) return;
    this.shiftHidden = hidden;
    if (hidden && !this.isDraggingGizmo) {
      this.sceneManager.transformControls.detach();
    } else if (!hidden && !this.isDraggingGizmo) {
      this.refreshHelpers();
    }
  }

  // --- Gizmo Drag Events ---

  private bindGizmoEvents() {
    const tc = this.sceneManager.transformControls;

    tc.addEventListener("dragging-changed", (event) => {
      this.isDraggingGizmo = Boolean(event.value);
      const state = useEditorStore.getState();

      if (this.isDraggingGizmo) {
        if (state.mode === "EDIT") {
          const mesh = this.getActiveEditMesh();
          if (mesh) {
            this.editPivotDummy.updateMatrixWorld(true);
            mesh.updateWorldMatrix(true, false);
            this.dragStartGizmoMatrix.copy(this.editPivotDummy.matrixWorld);
            this.dragStartTargetPoints = this.getActiveEditTargetPoints().map(
              (p) => p.clone(),
            );
            this.dragStartVertsSnapshot = this.selectedVerticesLocal.map((v) =>
              v.clone(),
            );
            this.dragStartEdgesSnapshot = this.selectedEdgesLocal.map((e) => ({
              a: e.a.clone(),
              b: e.b.clone(),
            }));
            const posAttr = mesh.geometry.getAttribute("position");
            this.dragBasePositions = new Float32Array(posAttr.array);
          }
        }
      } else {
        if (state.mode === "OBJECT" && state.pivotMode) {
          const obj = this.sceneManager.getObjectById(state.selectedId);
          if (obj) {
            const worldPivot = new THREE.Vector3();
            this.objectPivotDummy.getWorldPosition(worldPivot);
            GeometryEditor.shiftPivot(obj, worldPivot);
            this.sceneManager.syncSelectedTransform();
            this.sceneManager.pushHistory();
          }
        } else if (state.mode === "EDIT") {
          const mesh = this.getActiveEditMesh();
          this.dragBasePositions = null;
          if (mesh && state.mirrorX) {
            GeometryEditor.symmetrizeQuadDiagonals(mesh);
          }
          this.sceneManager.pushHistory();
          this.refreshHelpers();
        }
      }
    });

    tc.addEventListener("objectChange", () => {
      if (!this.isDraggingGizmo) return;
      const state = useEditorStore.getState();

      if (state.mode === "EDIT") {
        const mesh = this.getActiveEditMesh();
        if (!mesh || this.dragStartTargetPoints.length === 0) return;

        this.editPivotDummy.updateMatrixWorld(true);
        mesh.updateWorldMatrix(true, false);

        const invStartGizmo = this.dragStartGizmoMatrix.clone().invert();
        const worldDelta = new THREE.Matrix4().multiplyMatrices(
          this.editPivotDummy.matrixWorld,
          invStartGizmo,
        );
        const invMeshWorld = mesh.matrixWorld.clone().invert();
        const localDelta = new THREE.Matrix4()
          .multiplyMatrices(invMeshWorld, worldDelta)
          .multiply(mesh.matrixWorld);

        GeometryEditor.transformWeldedPoints(
          mesh,
          this.dragStartTargetPoints,
          localDelta,
          state.mirrorX,
          this.dragBasePositions || undefined,
        );

        const transformPoint = (orig: THREE.Vector3) => {
          const next = orig.clone().applyMatrix4(localDelta);
          if (state.mirrorX && Math.abs(orig.x) <= 1e-4) next.x = 0;
          return next;
        };

        this.selectedVerticesLocal =
          this.dragStartVertsSnapshot.map(transformPoint);
        this.selectedEdgesLocal = this.dragStartEdgesSnapshot.map((e) => ({
          a: transformPoint(e.a),
          b: transformPoint(e.b),
        }));

        this.rebuildLiveEditVisuals(mesh);
      }
    });
  }

  // --- Pointer, Occlusion-Aware Click & Marquee Box Select ---

  private bindPointerEvents() {
    this.domElement.addEventListener("pointerdown", this.onPointerDown);
    window.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("pointerup", this.onPointerUp);
  }

  private getNormalizedPointer(e: PointerEvent): THREE.Vector2 {
    const rect = this.domElement.getBoundingClientRect();
    return new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
  }

  private isWorldPointOccludedByMesh(
    worldPt: THREE.Vector3,
    mesh: THREE.Mesh,
  ): boolean {
    const camera = this.sceneManager.camera;
    const projected = worldPt.clone().project(camera);
    if (projected.z < -1 || projected.z > 1) return true;

    const rayOrigin = new THREE.Vector3();
    if (camera instanceof THREE.OrthographicCamera) {
      rayOrigin.set(projected.x, projected.y, -1).unproject(camera);
    } else {
      camera.getWorldPosition(rayOrigin);
    }

    const dir = worldPt.clone().sub(rayOrigin);
    const targetDist = dir.length();
    if (targetDist < 1e-5) return false;
    dir.divideScalar(targetDist);

    const occRay = new THREE.Raycaster(rayOrigin, dir, 0.001, targetDist);
    const mat = mesh.material as THREE.Material;
    const prevSide = mat.side;
    mat.side = THREE.DoubleSide;
    const hits = occRay.intersectObject(mesh, false);
    mat.side = prevSide;

    return hits.length > 0 && hits[0].distance < targetDist - 0.02;
  }

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || this.isDraggingGizmo) return;
    if (this.sceneManager.transformControls.dragging) return;

    this.pointerDownPos.set(e.clientX, e.clientY);

    if (e.shiftKey) {
      this.isMarqueeDragging = true;
      this.sceneManager.orbitControls.enabled = false;
      this.updateMarqueeRect(e.clientX, e.clientY);
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    if (!this.isMarqueeDragging) return;
    this.updateMarqueeRect(e.clientX, e.clientY);
  };

  private updateMarqueeRect(currX: number, currY: number) {
    if (!this.marqueeEl) return;
    const rect = this.domElement.getBoundingClientRect();
    const x1 = Math.max(
      0,
      Math.min(rect.width, this.pointerDownPos.x - rect.left),
    );
    const y1 = Math.max(
      0,
      Math.min(rect.height, this.pointerDownPos.y - rect.top),
    );
    const x2 = Math.max(0, Math.min(rect.width, currX - rect.left));
    const y2 = Math.max(0, Math.min(rect.height, currY - rect.top));

    const left = Math.min(x1, x2);
    const top = Math.min(y1, y2);
    const width = Math.abs(x2 - x1);
    const height = Math.abs(y2 - y1);

    if (width < 4 && height < 4) {
      this.marqueeEl.style.display = "none";
      return;
    }

    this.marqueeEl.style.display = "block";
    this.marqueeEl.style.left = `${left}px`;
    this.marqueeEl.style.top = `${top}px`;
    this.marqueeEl.style.width = `${width}px`;
    this.marqueeEl.style.height = `${height}px`;
  }

  private onPointerUp = (e: PointerEvent) => {
    if (e.button !== 0) return;

    const dragDist = this.pointerDownPos.distanceTo(
      new THREE.Vector2(e.clientX, e.clientY),
    );

    if (this.isMarqueeDragging) {
      this.isMarqueeDragging = false;
      if (this.marqueeEl) this.marqueeEl.style.display = "none";
      if (useEditorStore.getState().cameraView === "PERSP") {
        this.sceneManager.orbitControls.enabled = true;
      }

      if (dragDist >= 5) {
        this.executeMarqueeSelection(
          this.pointerDownPos.x,
          this.pointerDownPos.y,
          e.clientX,
          e.clientY,
        );
        return;
      }
    }

    if (dragDist >= 5 || this.isDraggingGizmo) return;
    this.handleViewportClick(e);
  };

  private executeMarqueeSelection(
    xA: number,
    yA: number,
    xB: number,
    yB: number,
  ) {
    const rect = this.domElement.getBoundingClientRect();
    const minX = Math.min(xA, xB) - rect.left;
    const maxX = Math.max(xA, xB) - rect.left;
    const minY = Math.min(yA, yB) - rect.top;
    const maxY = Math.max(yA, yB) - rect.top;

    const camera = this.sceneManager.camera;
    const state = useEditorStore.getState();

    const isInsideScreenBox = (worldPt: THREE.Vector3) => {
      const p = worldPt.clone().project(camera);
      if (p.z < -1 || p.z > 1) return false;
      const sx = (p.x * 0.5 + 0.5) * rect.width;
      const sy = (-p.y * 0.5 + 0.5) * rect.height;
      return sx >= minX && sx <= maxX && sy >= minY && sy <= maxY;
    };

    if (state.mode === "OBJECT") {
      const meshes = this.sceneManager.getAllMeshes();
      const hitIds = new Set<string>(state.selectedIds);
      const center = new THREE.Vector3();
      const box = new THREE.Box3();

      for (const m of meshes) {
        box.setFromObject(m);
        if (box.isEmpty()) continue;
        box.getCenter(center);
        if (isInsideScreenBox(center) && m.userData.id) {
          hitIds.add(m.userData.id);
        }
      }
      this.sceneManager.selectMultiple(Array.from(hitIds));
      this.refreshHelpers();
      return;
    }

    if (state.mode === "EDIT") {
      const mesh = this.getActiveEditMesh();
      if (!mesh) return;
      mesh.updateWorldMatrix(true, false);

      const respectOcclusion = !state.xrayVertices;
      const canSelectWorldPoint = (wp: THREE.Vector3) => {
        if (!isInsideScreenBox(wp)) return false;
        if (respectOcclusion && this.isWorldPointOccludedByMesh(wp, mesh))
          return false;
        return true;
      };

      if (state.editSubMode === "VERTEX") {
        const uniqueVerts = GeometryEditor.getUniqueVertices(mesh.geometry);
        for (const lv of uniqueVerts) {
          const wp = lv.clone().applyMatrix4(mesh.matrixWorld);
          if (
            canSelectWorldPoint(wp) &&
            !this.selectedVerticesLocal.some((s) => vMatch(s, lv))
          ) {
            this.selectedVerticesLocal.push(lv.clone());
          }
        }
      } else if (state.editSubMode === "EDGE") {
        const quadEdges = GeometryEditor.getUniqueQuadEdges(mesh.geometry);
        for (const edge of quadEdges) {
          const wa = edge.a.clone().applyMatrix4(mesh.matrixWorld);
          const wb = edge.b.clone().applyMatrix4(mesh.matrixWorld);
          const wMid = new THREE.Vector3()
            .addVectors(wa, wb)
            .multiplyScalar(0.5);

          const midHit = canSelectWorldPoint(wMid);
          const bothEndpointsHit =
            canSelectWorldPoint(wa) && canSelectWorldPoint(wb);
          if (
            (midHit || bothEndpointsHit) &&
            !this.selectedEdgesLocal.some((s) => edgeMatch(s, edge))
          ) {
            this.selectedEdgesLocal.push({
              a: edge.a.clone(),
              b: edge.b.clone(),
            });
          }
        }
      } else if (state.editSubMode === "FACE") {
        const pos = mesh.geometry.getAttribute("position");
        const triCount = Math.floor(pos.count / 3);
        const added = new Set<number>(this.selectedFaceTris);

        for (let t = 0; t < triCount; t++) {
          if (added.has(t)) continue;
          const v0 = new THREE.Vector3().fromBufferAttribute(pos, t * 3);
          const v1 = new THREE.Vector3().fromBufferAttribute(pos, t * 3 + 1);
          const v2 = new THREE.Vector3().fromBufferAttribute(pos, t * 3 + 2);
          const centroidWorld = v0
            .add(v1)
            .add(v2)
            .divideScalar(3)
            .applyMatrix4(mesh.matrixWorld);

          if (canSelectWorldPoint(centroidWorld)) {
            const quadTris = GeometryEditor.getConnectedQuadTriangles(
              mesh.geometry,
              t,
            );
            quadTris.forEach((idx) => added.add(idx));
          }
        }
        this.selectedFaceTris = Array.from(added);
      }

      this.refreshHelpers();
    }
  }

  private handleViewportClick(e: PointerEvent) {
    const ndc = this.getNormalizedPointer(e);
    this.raycaster.setFromCamera(ndc, this.sceneManager.camera);
    const state = useEditorStore.getState();

    // 1. OBJECT MODE
    if (state.mode === "OBJECT") {
      const meshes = this.sceneManager.getAllMeshes();
      const hits = this.raycaster.intersectObjects(meshes, false);
      if (hits.length === 0) {
        if (!e.shiftKey && !e.ctrlKey && !e.metaKey) {
          this.sceneManager.selectObject(null);
          this.refreshHelpers();
        }
        return;
      }

      const hitObj = hits[0].object;
      const id = hitObj.userData.id;
      if (!id) return;

      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        this.sceneManager.toggleSelectObject(id);
      } else {
        this.sceneManager.selectObject(id);
      }
      this.refreshHelpers();
      return;
    }

    // 2. PAINT MODE
    if (state.mode === "PAINT") {
      const meshes = this.sceneManager.getAllMeshes();
      const hits = this.raycaster.intersectObjects(meshes, false);
      if (hits.length === 0) return;

      const hit = hits[0];
      const mesh = hit.object;
      if (!(mesh instanceof THREE.Mesh)) return;

      if (mesh.userData.id && mesh.userData.id !== state.selectedId) {
        this.sceneManager.selectObject(mesh.userData.id);
      }

      if (state.paintSubMode === "OBJECT") {
        ColorManager.paintWholeMesh(mesh, state.activeColor);
        this.sceneManager.pushHistory();
      } else if (typeof hit.faceIndex === "number") {
        const quadTris = GeometryEditor.getConnectedQuadTriangles(
          mesh.geometry,
          hit.faceIndex,
        );
        this.paintTrianglesWithMirror(
          mesh,
          quadTris,
          state.activeColor,
          state.mirrorX,
        );
        this.sceneManager.pushHistory();
      }
      return;
    }

    // 3. EDIT MODE
    if (state.mode === "EDIT") {
      const mesh = this.getActiveEditMesh();
      if (!mesh) return;

      const meshHits = this.raycaster.intersectObject(mesh, false);
      const maxVisibleDist =
        !state.xrayVertices && meshHits.length > 0
          ? meshHits[0].distance + 0.025
          : Infinity;

      if (state.editSubMode === "VERTEX") {
        const vHits = this.raycaster
          .intersectObjects(this.vertexHandles, false)
          .filter((h) => h.distance <= maxVisibleDist);

        if (vHits.length > 0) {
          const localPt = vHits[0].object.userData.localVertex as THREE.Vector3;
          if (e.shiftKey) {
            const idx = this.selectedVerticesLocal.findIndex((s) =>
              vMatch(s, localPt),
            );
            if (idx >= 0) this.selectedVerticesLocal.splice(idx, 1);
            else this.selectedVerticesLocal.push(localPt.clone());
          } else {
            this.selectedVerticesLocal = [localPt.clone()];
          }
          this.refreshHelpers();
          return;
        }
      } else if (state.editSubMode === "EDGE") {
        const eHits = this.raycaster
          .intersectObjects(this.edgePickCylinders, false)
          .filter((h) => h.distance <= maxVisibleDist);

        if (eHits.length > 0) {
          const edge = eHits[0].object.userData.localEdge as QuadEdge;
          if (e.shiftKey) {
            const idx = this.selectedEdgesLocal.findIndex((s) =>
              edgeMatch(s, edge),
            );
            if (idx >= 0) this.selectedEdgesLocal.splice(idx, 1);
            else
              this.selectedEdgesLocal.push({
                a: edge.a.clone(),
                b: edge.b.clone(),
              });
          } else {
            this.selectedEdgesLocal = [
              { a: edge.a.clone(), b: edge.b.clone() },
            ];
          }
          this.refreshHelpers();
          return;
        }
      } else if (state.editSubMode === "FACE") {
        if (meshHits.length > 0 && typeof meshHits[0].faceIndex === "number") {
          const quadTris = GeometryEditor.getConnectedQuadTriangles(
            mesh.geometry,
            meshHits[0].faceIndex,
          );
          if (e.shiftKey) {
            const allPresent = quadTris.every((t) =>
              this.selectedFaceTris.includes(t),
            );
            if (allPresent) {
              this.selectedFaceTris = this.selectedFaceTris.filter(
                (t) => !quadTris.includes(t),
              );
            } else {
              this.selectedFaceTris = Array.from(
                new Set([...this.selectedFaceTris, ...quadTris]),
              );
            }
          } else {
            this.selectedFaceTris = quadTris;
          }
          this.refreshHelpers();
          return;
        }
      }

      if (!e.shiftKey) {
        this.selectedVerticesLocal = [];
        this.selectedEdgesLocal = [];
        this.selectedFaceTris = [];
        this.refreshHelpers();
      }
    }
  }

  private paintTrianglesWithMirror(
    mesh: THREE.Mesh,
    triIndices: number[],
    hexColor: string,
    mirrorX: boolean,
  ) {
    const pos = mesh.geometry.getAttribute("position");
    const col = mesh.geometry.getAttribute("color");
    if (!col) return;

    const color = new THREE.Color(hexColor);
    const toPaint = new Set<number>(triIndices);

    if (mirrorX) {
      const triCount = Math.floor(pos.count / 3);
      const getCentroid = (t: number) =>
        new THREE.Vector3()
          .fromBufferAttribute(pos, t * 3)
          .add(new THREE.Vector3().fromBufferAttribute(pos, t * 3 + 1))
          .add(new THREE.Vector3().fromBufferAttribute(pos, t * 3 + 2))
          .divideScalar(3);

      const srcCentroids = triIndices.map(getCentroid);
      for (let t = 0; t < triCount; t++) {
        if (toPaint.has(t)) continue;
        const c = getCentroid(t);
        const mirrored = srcCentroids.some(
          (sc) =>
            Math.abs(sc.x) > 1e-4 &&
            Math.abs(c.x - -sc.x) < 1e-3 &&
            Math.abs(c.y - sc.y) < 1e-3 &&
            Math.abs(c.z - sc.z) < 1e-3,
        );
        if (mirrored) toPaint.add(t);
      }
    }

    for (const t of toPaint) {
      for (let k = 0; k < 3; k++) {
        col.setXYZ(t * 3 + k, color.r, color.g, color.b);
      }
    }
    col.needsUpdate = true;
  }

  // --- Modeling Operations ---

  private getActiveEditMesh(): THREE.Mesh | null {
    const obj = this.sceneManager.getObjectById(
      useEditorStore.getState().selectedId,
    );
    return obj instanceof THREE.Mesh ? obj : null;
  }

  private getActiveEditTargetPoints(): THREE.Vector3[] {
    const state = useEditorStore.getState();
    const mesh = this.getActiveEditMesh();
    if (!mesh) return [];

    if (state.editSubMode === "VERTEX") {
      return this.selectedVerticesLocal;
    }
    if (state.editSubMode === "EDGE") {
      const pts: THREE.Vector3[] = [];
      for (const e of this.selectedEdgesLocal) {
        if (!pts.some((p) => vMatch(p, e.a))) pts.push(e.a);
        if (!pts.some((p) => vMatch(p, e.b))) pts.push(e.b);
      }
      return pts;
    }
    if (state.editSubMode === "FACE") {
      const pos = mesh.geometry.getAttribute("position");
      const pts: THREE.Vector3[] = [];
      for (const t of this.selectedFaceTris) {
        for (let k = 0; k < 3; k++) {
          const idx = t * 3 + k;
          if (idx >= pos.count) continue;
          const v = new THREE.Vector3().fromBufferAttribute(pos, idx);
          if (!pts.some((p) => vMatch(p, v))) pts.push(v);
        }
      }
      return pts;
    }
    return [];
  }

  public nudgeSelection(dx: number, dy: number, dz: number): boolean {
    const state = useEditorStore.getState();

    if (state.mode === "OBJECT") {
      const targets = this.sceneManager.getTopLevelSelectedObjects();
      if (targets.length === 0) return false;
      for (const obj of targets) {
        obj.position.x += dx;
        obj.position.y += dy;
        obj.position.z += dz;
      }
      this.sceneManager.syncSelectedTransform();
      this.sceneManager.pushHistory();
      this.refreshHelpers();
      return true;
    }

    if (state.mode === "EDIT") {
      const mesh = this.getActiveEditMesh();
      const targetPts = this.getActiveEditTargetPoints();
      if (!mesh || targetPts.length === 0) return false;

      mesh.updateWorldMatrix(true, false);
      const worldDelta = new THREE.Matrix4().makeTranslation(dx, dy, dz);
      const invMesh = mesh.matrixWorld.clone().invert();
      const localDelta = new THREE.Matrix4()
        .multiplyMatrices(invMesh, worldDelta)
        .multiply(mesh.matrixWorld);

      GeometryEditor.transformWeldedPoints(
        mesh,
        targetPts,
        localDelta,
        state.mirrorX,
      );

      const movePt = (pt: THREE.Vector3) => {
        const next = pt.clone().applyMatrix4(localDelta);
        if (state.mirrorX && Math.abs(pt.x) <= 1e-4) next.x = 0;
        return next;
      };
      this.selectedVerticesLocal = this.selectedVerticesLocal.map(movePt);
      this.selectedEdgesLocal = this.selectedEdgesLocal.map((e) => ({
        a: movePt(e.a),
        b: movePt(e.b),
      }));

      this.sceneManager.pushHistory();
      this.refreshHelpers();
      return true;
    }

    return false;
  }

  public sliceSelectedMeshAxis(axis: "x" | "y" | "z") {
    const state = useEditorStore.getState();
    const mesh = this.getActiveEditMesh();
    if (!mesh) return;

    GeometryEditor.sliceMeshAxis(mesh, axis, state.mirrorX);
    this.selectedVerticesLocal = [];
    this.selectedEdgesLocal = [];
    this.selectedFaceTris = [];
    this.sceneManager.pushHistory();
    this.refreshHelpers();
  }

  public extrudeSelectedFaces(distance: number) {
    const state = useEditorStore.getState();
    const mesh = this.getActiveEditMesh();
    if (!mesh || this.selectedFaceTris.length === 0) return;

    const nextTop = GeometryEditor.extrudeFaces(
      mesh,
      this.selectedFaceTris,
      distance,
      state.mirrorX,
    );
    this.selectedFaceTris = nextTop;
    this.sceneManager.pushHistory();
    this.refreshHelpers();
  }

  public subdivideSelectedMesh() {
    const state = useEditorStore.getState();
    const mesh = this.getActiveEditMesh();
    if (!mesh) return;

    GeometryEditor.subdivideMesh(mesh, state.mirrorX);
    this.selectedVerticesLocal = [];
    this.selectedEdgesLocal = [];
    this.selectedFaceTris = [];
    this.sceneManager.pushHistory();
    this.refreshHelpers();
  }

  public smoothSubdivideSelectedMesh() {
    const state = useEditorStore.getState();
    const mesh = this.getActiveEditMesh();
    if (!mesh) return;

    GeometryEditor.smoothSubdivideMesh(mesh, state.mirrorX);
    this.selectedVerticesLocal = [];
    this.selectedEdgesLocal = [];
    this.selectedFaceTris = [];
    this.sceneManager.pushHistory();
    this.refreshHelpers();
  }

  // --- Helper Rendering & Gizmo Attachment ---

  private clearHelpers() {
    this.helperRoot.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh ||
        obj instanceof THREE.Line ||
        obj instanceof THREE.LineSegments
      ) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material))
          obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
    while (this.helperRoot.children.length > 0) {
      this.helperRoot.remove(this.helperRoot.children[0]);
    }
    this.vertexHandles = [];
    this.edgePickCylinders = [];
    this.selectionBoxes = [];
  }

  private rebuildLiveEditVisuals(mesh: THREE.Mesh) {
    this.clearHelpers();
    mesh.updateWorldMatrix(true, false);

    const state = useEditorStore.getState();
    const wirePositions = GeometryEditor.getQuadWireframePositions(
      mesh.geometry,
    );
    const wireGeom = new THREE.BufferGeometry();
    wireGeom.setAttribute(
      "position",
      new THREE.BufferAttribute(wirePositions, 3),
    );
    const wireMat = new THREE.LineBasicMaterial({
      color: "#a1a1aa",
      depthTest: true,
    });
    const wireLines = new THREE.LineSegments(wireGeom, wireMat);
    wireLines.matrixAutoUpdate = false;
    wireLines.matrix.copy(mesh.matrixWorld);
    this.helperRoot.add(wireLines);

    this.renderProportionalRing(
      mesh,
      state.proportionalEnabled,
      state.proportionalRadius,
    );
  }

  private renderProportionalRing(
    mesh: THREE.Mesh,
    enabled: boolean,
    radius: number,
  ) {
    if (!enabled) return;
    const pts = this.getActiveEditTargetPoints();
    if (pts.length === 0) return;

    const centroidLocal = new THREE.Vector3();
    for (const p of pts) centroidLocal.add(p);
    centroidLocal.divideScalar(pts.length);
    const centroidWorld = centroidLocal.applyMatrix4(mesh.matrixWorld);

    const segments = 48;
    const ringPts: THREE.Vector3[] = [];
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      ringPts.push(
        new THREE.Vector3(Math.cos(a) * radius, Math.sin(a) * radius, 0),
      );
    }
    const geom = new THREE.BufferGeometry().setFromPoints(ringPts);
    const mat = new THREE.LineBasicMaterial({
      color: "#f97316",
      transparent: true,
      opacity: 0.75,
      depthTest: false,
    });
    const ring = new THREE.LineLoop(geom, mat);
    ring.position.copy(centroidWorld);
    ring.quaternion.copy(this.sceneManager.camera.quaternion);
    this.helperRoot.add(ring);
  }

  public refreshHelpers() {
    if (this.isDraggingGizmo) return;

    this.clearHelpers();
    const tc = this.sceneManager.transformControls;
    const state = useEditorStore.getState();

    // 1. OBJECT MODE
    if (state.mode === "OBJECT") {
      const targets = this.sceneManager.getTopLevelSelectedObjects();
      if (targets.length === 0) {
        tc.detach();
        return;
      }

      for (const obj of targets) {
        const box = new THREE.BoxHelper(obj, "#f97316");
        this.helperRoot.add(box);
        this.selectionBoxes.push(box);
      }

      if (this.shiftHidden) {
        tc.detach();
        return;
      }

      if (targets.length === 1) {
        const single = targets[0];
        if (state.pivotMode) {
          single.updateWorldMatrix(true, false);
          single.getWorldPosition(this.objectPivotDummy.position);
          this.objectPivotDummy.rotation.set(0, 0, 0);
          this.objectPivotDummy.scale.set(1, 1, 1);
          tc.attach(this.objectPivotDummy);
        } else {
          tc.attach(single);
        }
      } else {
        tc.attach(targets[targets.length - 1]);
      }
      return;
    }

    // 2. PAINT MODE
    if (state.mode === "PAINT") {
      tc.detach();
      const obj = this.sceneManager.getObjectById(state.selectedId);
      if (obj) {
        const box = new THREE.BoxHelper(obj, "#38bdf8");
        this.helperRoot.add(box);
      }
      return;
    }

    // 3. EDIT MODE
    const mesh = this.getActiveEditMesh();
    if (!mesh) {
      tc.detach();
      return;
    }

    mesh.updateWorldMatrix(true, false);

    // Quad Wireframe Overlay
    const wirePositions = GeometryEditor.getQuadWireframePositions(
      mesh.geometry,
    );
    const wireGeom = new THREE.BufferGeometry();
    wireGeom.setAttribute(
      "position",
      new THREE.BufferAttribute(wirePositions, 3),
    );
    const wireMat = new THREE.LineBasicMaterial({
      color: "#d4d4d8",
      depthTest: true,
    });
    const wireLines = new THREE.LineSegments(wireGeom, wireMat);
    wireLines.matrixAutoUpdate = false;
    wireLines.matrix.copy(mesh.matrixWorld);
    this.helperRoot.add(wireLines);

    // Sub-Mode Visuals
    if (state.editSubMode === "VERTEX") {
      const uniqueVerts = GeometryEditor.getUniqueVertices(mesh.geometry);
      const sphereGeom = new THREE.SphereGeometry(0.018, 10, 10);

      for (const lv of uniqueVerts) {
        const isSelected = this.selectedVerticesLocal.some((s) =>
          vMatch(s, lv),
        );
        const mat = new THREE.MeshBasicMaterial({
          color: isSelected ? "#f97316" : "#38bdf8",
          depthTest: !state.xrayVertices,
          transparent: state.xrayVertices,
          opacity: state.xrayVertices ? 0.88 : 1,
        });
        const handle = new THREE.Mesh(sphereGeom, mat);
        handle.position.copy(lv).applyMatrix4(mesh.matrixWorld);
        if (isSelected) handle.scale.setScalar(1.3);
        handle.userData.localVertex = lv.clone();
        this.helperRoot.add(handle);
        this.vertexHandles.push(handle);
      }
    } else if (state.editSubMode === "EDGE") {
      const quadEdges = GeometryEditor.getUniqueQuadEdges(mesh.geometry);
      const selectedLinePts: number[] = [];

      for (const edge of quadEdges) {
        const wa = edge.a.clone().applyMatrix4(mesh.matrixWorld);
        const wb = edge.b.clone().applyMatrix4(mesh.matrixWorld);
        const isSelected = this.selectedEdgesLocal.some((s) =>
          edgeMatch(s, edge),
        );

        if (isSelected) {
          selectedLinePts.push(wa.x, wa.y, wa.z, wb.x, wb.y, wb.z);
        }

        const dir = new THREE.Vector3().subVectors(wb, wa);
        const len = dir.length();
        if (len < 1e-5) continue;

        const pickGeom = new THREE.CylinderGeometry(0.016, 0.016, len, 6);
        const pickMat = new THREE.MeshBasicMaterial({
          visible: false,
          depthTest: !state.xrayVertices,
        });
        const pickMesh = new THREE.Mesh(pickGeom, pickMat);
        pickMesh.position.addVectors(wa, wb).multiplyScalar(0.5);
        pickMesh.quaternion.setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          dir.normalize(),
        );
        pickMesh.userData.localEdge = { a: edge.a.clone(), b: edge.b.clone() };
        this.helperRoot.add(pickMesh);
        this.edgePickCylinders.push(pickMesh);
      }

      if (selectedLinePts.length > 0) {
        const selGeom = new THREE.BufferGeometry();
        selGeom.setAttribute(
          "position",
          new THREE.Float32BufferAttribute(selectedLinePts, 3),
        );
        const selMat = new THREE.LineBasicMaterial({
          color: "#f97316",
          depthTest: false,
        });
        this.helperRoot.add(new THREE.LineSegments(selGeom, selMat));
      }
    } else if (state.editSubMode === "FACE") {
      const pos = mesh.geometry.getAttribute("position");
      const faceVerts: number[] = [];

      for (const t of this.selectedFaceTris) {
        for (let k = 0; k < 3; k++) {
          const idx = t * 3 + k;
          if (idx >= pos.count) continue;
          const wp = new THREE.Vector3()
            .fromBufferAttribute(pos, idx)
            .applyMatrix4(mesh.matrixWorld);
          faceVerts.push(wp.x, wp.y, wp.z);
        }
      }

      if (faceVerts.length > 0) {
        const fGeom = new THREE.BufferGeometry();
        fGeom.setAttribute(
          "position",
          new THREE.Float32BufferAttribute(faceVerts, 3),
        );
        const fMat = new THREE.MeshBasicMaterial({
          color: "#f97316",
          transparent: true,
          opacity: 0.42,
          side: THREE.DoubleSide,
          depthTest: false,
        });
        this.helperRoot.add(new THREE.Mesh(fGeom, fMat));
      }
    }

    // Proportional Editing Radius Ring
    this.renderProportionalRing(
      mesh,
      state.proportionalEnabled,
      state.proportionalRadius,
    );

    // Attach Gizmo to Active Edit Selection Centroid
    const activePts = this.getActiveEditTargetPoints();
    if (activePts.length === 0 || this.shiftHidden) {
      tc.detach();
      return;
    }

    const centroidWorld = new THREE.Vector3();
    for (const lp of activePts) {
      centroidWorld.add(lp.clone().applyMatrix4(mesh.matrixWorld));
    }
    centroidWorld.divideScalar(activePts.length);

    this.editPivotDummy.position.copy(centroidWorld);
    this.editPivotDummy.rotation.set(0, 0, 0);
    this.editPivotDummy.scale.set(1, 1, 1);
    this.editPivotDummy.updateMatrixWorld(true);
    tc.attach(this.editPivotDummy);
  }
}
