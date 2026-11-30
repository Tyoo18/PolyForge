import * as THREE from "three";
import { SceneManager } from "./SceneManager";
import { GeometryEditor, type QuadEdge } from "./GeometryEditor";
import { ColorManager } from "./ColorManager";
import { useEditorStore } from "../store/useEditorStore";

interface LocalEdgeSelection {
  a: THREE.Vector3;
  b: THREE.Vector3;
}

export class InteractionManager {
  private sceneManager: SceneManager;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private pointerDownPos = new THREE.Vector2();
  private shiftHideGizmo = false;

  // Visual Helpers
  private selectionWireframeGroup: THREE.Group | null = null;
  private faceHighlightMesh: THREE.Mesh;
  private vertexHandleGroup: THREE.Group;
  private edgeHandleGroup: THREE.Group;
  private vertexSphereGeom = new THREE.SphereGeometry(0.03, 8, 8);
  private edgeCylinderGeom = new THREE.CylinderGeometry(0.014, 0.014, 1, 6);

  // Proxies for Gizmo attachment in Multi-Object, Edit & Pivot modes
  private multiProxy = new THREE.Object3D();
  private prevMultiProxyMatrix = new THREE.Matrix4();
  private editProxy = new THREE.Object3D();
  private prevEditProxyMatrix = new THREE.Matrix4();
  private pivotProxy = new THREE.Object3D();

  // Active Multi-Select Edit State
  private selectedVerticesLocal: THREE.Vector3[] = [];
  private selectedEdgesLocal: LocalEdgeSelection[] = [];
  private selectedFaceTris: number[] = [];

  constructor(sceneManager: SceneManager) {
    this.sceneManager = sceneManager;

    const highlightGeom = new THREE.BufferGeometry();
    const highlightMat = new THREE.MeshBasicMaterial({
      color: "#f97316",
      transparent: true,
      opacity: 0.4,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this.faceHighlightMesh = new THREE.Mesh(highlightGeom, highlightMat);
    this.faceHighlightMesh.visible = false;
    this.faceHighlightMesh.renderOrder = 999;
    this.sceneManager.helperGroup.add(this.faceHighlightMesh);

    this.vertexHandleGroup = new THREE.Group();
    this.sceneManager.helperGroup.add(this.vertexHandleGroup);

    this.edgeHandleGroup = new THREE.Group();
    this.sceneManager.helperGroup.add(this.edgeHandleGroup);

    this.sceneManager.scene.add(this.multiProxy);
    this.sceneManager.scene.add(this.editProxy);
    this.sceneManager.scene.add(this.pivotProxy);

    this.sceneManager.transformControls.addEventListener(
      "objectChange",
      this.handleProxyChange,
    );
    this.sceneManager.transformControls.addEventListener(
      "dragging-changed",
      (e) => {
        if (!e.value) {
          const state = useEditorStore.getState();
          if (state.pivotMode) {
            const obj = this.sceneManager.getObjectById(state.selectedId);
            if (obj) {
              GeometryEditor.shiftPivot(obj, this.pivotProxy.position);
              this.sceneManager.syncSelectedTransform();
              this.sceneManager.pushHistory();
            }
          } else if (state.mode === "EDIT") {
            const obj = this.sceneManager.getObjectById(state.selectedId);
            if (obj instanceof THREE.Mesh) {
              this.resyncEditSelectionToMesh(obj);
              this.refreshHelpers();
            }
          }
        }
      },
    );

    const dom = this.sceneManager.renderer.domElement;
    dom.addEventListener("pointerdown", this.onPointerDown);
    dom.addEventListener("pointerup", this.onPointerUp);
    dom.addEventListener("pointermove", this.onPointerMove);
  }

  public dispose() {
    const dom = this.sceneManager.renderer.domElement;
    dom.removeEventListener("pointerdown", this.onPointerDown);
    dom.removeEventListener("pointerup", this.onPointerUp);
    dom.removeEventListener("pointermove", this.onPointerMove);
    this.clearSelectionWireframe();
    this.clearVertexHandles();
    this.clearEdgeHandles();
    this.vertexSphereGeom.dispose();
    this.edgeCylinderGeom.dispose();
    this.faceHighlightMesh.geometry.dispose();
  }

  private getGizmoHelperObject(): THREE.Object3D | null {
    const tc = this.sceneManager.transformControls as unknown as {
      getHelper?: () => THREE.Object3D;
    };
    if (typeof tc.getHelper === "function") {
      return tc.getHelper();
    }
    return this.sceneManager.transformControls as unknown as THREE.Object3D;
  }

  private syncGizmoVisibility() {
    const hasTarget = Boolean(this.sceneManager.transformControls.object);
    const shouldShow = hasTarget && !this.shiftHideGizmo;
    this.sceneManager.transformControls.enabled = shouldShow;
    const gizmo = this.getGizmoHelperObject();
    if (gizmo) {
      gizmo.visible = shouldShow;
    }
  }

  /**
   * Temporarily hides & disables the 3D coordinate gizmo while Shift is held
   * so clicking or marquee-dragging vertices/edges/faces never collides with gizmo arrows.
   */
  public setShiftHideGizmo(hidden: boolean) {
    if (this.shiftHideGizmo === hidden) return;
    this.shiftHideGizmo = hidden;
    this.syncGizmoVisibility();
  }

  private updatePointer(e: PointerEvent) {
    const rect = this.sceneManager.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    this.pointerDownPos.set(e.clientX, e.clientY);
  };

  private onPointerMove = (e: PointerEvent) => {
    const state = useEditorStore.getState();
    if (state.mode !== "PAINT" || state.paintSubMode !== "FACE") return;

    this.updatePointer(e);
    this.raycaster.setFromCamera(this.pointer, this.sceneManager.camera);
    const hits = this.raycaster.intersectObjects(
      this.sceneManager.getAllMeshes(),
      false,
    );

    if (hits.length > 0 && hits[0].faceIndex != null) {
      const hitMesh = hits[0].object as THREE.Mesh;
      const tris = GeometryEditor.getConnectedQuadTriangles(
        hitMesh.geometry,
        hits[0].faceIndex,
      );
      this.showFaceOverlay(hitMesh, tris);
    } else {
      this.faceHighlightMesh.visible = false;
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const moveDist = Math.hypot(
      e.clientX - this.pointerDownPos.x,
      e.clientY - this.pointerDownPos.y,
    );
    if (moveDist > 5) return;
    if (this.sceneManager.transformControls.dragging) return;

    this.updatePointer(e);
    this.raycaster.setFromCamera(this.pointer, this.sceneManager.camera);

    const state = useEditorStore.getState();

    // 1. OBJECT MODE
    if (state.mode === "OBJECT") {
      if (state.pivotMode) return;
      const hits = this.raycaster.intersectObjects(
        this.sceneManager.getAllMeshes(),
        false,
      );
      if (hits.length > 0) {
        let target: THREE.Object3D = hits[0].object;
        if (
          e.altKey &&
          target.parent &&
          target.parent !== this.sceneManager.assetRoot
        ) {
          target = target.parent;
        }
        if (target.userData.id) {
          if (e.ctrlKey || e.metaKey || e.shiftKey) {
            this.sceneManager.toggleSelectObject(target.userData.id);
          } else {
            this.sceneManager.selectObject(target.userData.id);
          }
          this.refreshHelpers();
        }
      } else if (!e.ctrlKey && !e.metaKey && !e.shiftKey) {
        this.sceneManager.selectObject(null);
        this.refreshHelpers();
      }
      return;
    }

    // 2. EDIT MODE (Vertex, Edge, and Face selection with Shift/Ctrl multi-select)
    if (state.mode === "EDIT") {
      const selectedObj = this.sceneManager.getObjectById(state.selectedId);
      if (!(selectedObj instanceof THREE.Mesh)) return;
      const isAdditive = e.shiftKey || e.ctrlKey || e.metaKey;

      if (state.editSubMode === "VERTEX") {
        const handleHits = this.raycaster.intersectObjects(
          this.vertexHandleGroup.children,
          false,
        );
        if (handleHits.length > 0) {
          const localPt = (
            handleHits[0].object.userData.localPos as THREE.Vector3
          ).clone();
          this.selectedEdgesLocal = [];
          this.selectedFaceTris = [];

          if (isAdditive) {
            const existingIdx = this.selectedVerticesLocal.findIndex(
              (v) => v.distanceTo(localPt) < 1e-4,
            );
            if (existingIdx !== -1) {
              this.selectedVerticesLocal.splice(existingIdx, 1);
            } else {
              this.selectedVerticesLocal.push(localPt);
            }
          } else {
            this.selectedVerticesLocal = [localPt];
          }
          this.refreshHelpers();
        } else if (!isAdditive) {
          this.selectedVerticesLocal = [];
          this.refreshHelpers();
        }
      } else if (state.editSubMode === "EDGE") {
        const edgeHits = this.raycaster.intersectObjects(
          this.edgeHandleGroup.children,
          false,
        );
        if (edgeHits.length > 0) {
          const edgeA = (
            edgeHits[0].object.userData.edgeA as THREE.Vector3
          ).clone();
          const edgeB = (
            edgeHits[0].object.userData.edgeB as THREE.Vector3
          ).clone();
          this.selectedVerticesLocal = [];
          this.selectedFaceTris = [];

          const sameEdge = (item: LocalEdgeSelection) =>
            (item.a.distanceTo(edgeA) < 1e-4 &&
              item.b.distanceTo(edgeB) < 1e-4) ||
            (item.a.distanceTo(edgeB) < 1e-4 &&
              item.b.distanceTo(edgeA) < 1e-4);

          if (isAdditive) {
            const existingIdx = this.selectedEdgesLocal.findIndex(sameEdge);
            if (existingIdx !== -1) {
              this.selectedEdgesLocal.splice(existingIdx, 1);
            } else {
              this.selectedEdgesLocal.push({ a: edgeA, b: edgeB });
            }
          } else {
            this.selectedEdgesLocal = [{ a: edgeA, b: edgeB }];
          }
          this.refreshHelpers();
        } else if (!isAdditive) {
          this.selectedEdgesLocal = [];
          this.refreshHelpers();
        }
      } else if (state.editSubMode === "FACE") {
        const meshHits = this.raycaster.intersectObject(selectedObj, false);
        if (meshHits.length > 0 && meshHits[0].faceIndex != null) {
          const tris = GeometryEditor.getConnectedQuadTriangles(
            selectedObj.geometry,
            meshHits[0].faceIndex,
          );
          this.selectedVerticesLocal = [];
          this.selectedEdgesLocal = [];

          if (isAdditive) {
            const alreadySelected = tris.every((t) =>
              this.selectedFaceTris.includes(t),
            );
            if (alreadySelected) {
              this.selectedFaceTris = this.selectedFaceTris.filter(
                (t) => !tris.includes(t),
              );
            } else {
              this.selectedFaceTris = Array.from(
                new Set([...this.selectedFaceTris, ...tris]),
              );
            }
          } else {
            this.selectedFaceTris = tris;
          }
          this.refreshHelpers();
        } else if (!isAdditive) {
          this.selectedFaceTris = [];
          this.refreshHelpers();
        }
      }
      return;
    }

    // 3. PAINT MODE
    if (state.mode === "PAINT") {
      const hits = this.raycaster.intersectObjects(
        this.sceneManager.getAllMeshes(),
        false,
      );
      if (hits.length > 0) {
        const hitMesh = hits[0].object as THREE.Mesh;
        if (hitMesh.userData.id) {
          useEditorStore.getState().setSelectedId(hitMesh.userData.id);
        }
        if (state.paintSubMode === "OBJECT") {
          ColorManager.paintWholeMesh(hitMesh, state.activeColor);
        } else if (hits[0].faceIndex != null) {
          ColorManager.paintFace(
            hitMesh,
            hits[0].faceIndex,
            state.activeColor,
            state.mirrorX,
          );
        }
        this.sceneManager.pushHistory();
      }
    }
  };

  /**
   * Marquee Box Select (Shift+Drag):
   * Works in OBJECT mode (selects meshes/groups) AND EDIT mode (selects vertices, edges, or faces).
   */
  public boxSelect(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    additive: boolean,
  ) {
    const state = useEditorStore.getState();
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2);
    const maxY = Math.max(y1, y2);

    const rect = this.sceneManager.renderer.domElement.getBoundingClientRect();
    this.sceneManager.camera.updateMatrixWorld();

    const isInsideBox = (worldPt: THREE.Vector3) => {
      const projected = worldPt.clone().project(this.sceneManager.camera);
      if (projected.z > 1) return false;
      const sx = ((projected.x + 1) / 2) * rect.width + rect.left;
      const sy = ((-projected.y + 1) / 2) * rect.height + rect.top;
      return sx >= minX && sx <= maxX && sy >= minY && sy <= maxY;
    };

    if (state.mode === "OBJECT") {
      const matchedIds: string[] = [];
      const box = new THREE.Box3();

      for (const child of this.sceneManager.assetRoot.children) {
        if (!child.visible || !child.userData.id) continue;
        box.setFromObject(child);
        if (box.isEmpty()) continue;

        const samplePoints = [
          box.getCenter(new THREE.Vector3()),
          new THREE.Vector3(box.min.x, box.min.y, box.min.z),
          new THREE.Vector3(box.min.x, box.min.y, box.max.z),
          new THREE.Vector3(box.min.x, box.max.y, box.min.z),
          new THREE.Vector3(box.min.x, box.max.y, box.max.z),
          new THREE.Vector3(box.max.x, box.min.y, box.min.z),
          new THREE.Vector3(box.max.x, box.min.y, box.max.z),
          new THREE.Vector3(box.max.x, box.max.y, box.min.z),
          new THREE.Vector3(box.max.x, box.max.y, box.max.z),
        ];

        if (samplePoints.some(isInsideBox)) {
          matchedIds.push(child.userData.id);
        }
      }

      if (additive) {
        this.sceneManager.selectMultiple([...state.selectedIds, ...matchedIds]);
      } else {
        this.sceneManager.selectMultiple(matchedIds);
      }
      this.refreshHelpers();
      return;
    }

    if (state.mode === "EDIT") {
      const selectedObj = this.sceneManager.getObjectById(state.selectedId);
      if (!(selectedObj instanceof THREE.Mesh)) return;
      selectedObj.updateWorldMatrix(true, false);

      if (state.editSubMode === "VERTEX") {
        const uniqueVerts = GeometryEditor.getUniqueVertices(
          selectedObj.geometry,
        );
        const matched: THREE.Vector3[] = [];
        for (const v of uniqueVerts) {
          const wp = v.clone().applyMatrix4(selectedObj.matrixWorld);
          if (isInsideBox(wp)) {
            matched.push(v);
          }
        }
        this.selectedEdgesLocal = [];
        this.selectedFaceTris = [];
        if (additive) {
          for (const m of matched) {
            if (
              !this.selectedVerticesLocal.some((ex) => ex.distanceTo(m) < 1e-4)
            ) {
              this.selectedVerticesLocal.push(m);
            }
          }
        } else {
          this.selectedVerticesLocal = matched;
        }
        this.refreshHelpers();
      } else if (state.editSubMode === "EDGE") {
        const quadEdges = GeometryEditor.getUniqueQuadEdges(
          selectedObj.geometry,
        );
        const matched: LocalEdgeSelection[] = [];
        for (const edge of quadEdges) {
          const midWorld = edge.a
            .clone()
            .add(edge.b)
            .multiplyScalar(0.5)
            .applyMatrix4(selectedObj.matrixWorld);
          if (isInsideBox(midWorld)) {
            matched.push({ a: edge.a.clone(), b: edge.b.clone() });
          }
        }
        this.selectedVerticesLocal = [];
        this.selectedFaceTris = [];
        if (additive) {
          for (const m of matched) {
            const exists = this.selectedEdgesLocal.some(
              (ex) =>
                (ex.a.distanceTo(m.a) < 1e-4 && ex.b.distanceTo(m.b) < 1e-4) ||
                (ex.a.distanceTo(m.b) < 1e-4 && ex.b.distanceTo(m.a) < 1e-4),
            );
            if (!exists) this.selectedEdgesLocal.push(m);
          }
        } else {
          this.selectedEdgesLocal = matched;
        }
        this.refreshHelpers();
      } else if (state.editSubMode === "FACE") {
        const pos = selectedObj.geometry.getAttribute("position");
        const triCount = Math.floor(pos.count / 3);
        const matchedTris = new Set<number>();

        for (let t = 0; t < triCount; t++) {
          const c = new THREE.Vector3()
            .fromBufferAttribute(pos, t * 3)
            .add(new THREE.Vector3().fromBufferAttribute(pos, t * 3 + 1))
            .add(new THREE.Vector3().fromBufferAttribute(pos, t * 3 + 2))
            .divideScalar(3)
            .applyMatrix4(selectedObj.matrixWorld);

          if (isInsideBox(c)) {
            for (const qt of GeometryEditor.getConnectedQuadTriangles(
              selectedObj.geometry,
              t,
            )) {
              matchedTris.add(qt);
            }
          }
        }

        this.selectedVerticesLocal = [];
        this.selectedEdgesLocal = [];
        if (additive) {
          this.selectedFaceTris = Array.from(
            new Set([...this.selectedFaceTris, ...matchedTris]),
          );
        } else {
          this.selectedFaceTris = Array.from(matchedTris);
        }
        this.refreshHelpers();
      }
    }
  }

  /**
   * Keyboard Arrow Nudge (dx, dy, dz in world units) for both Object Mode and Edit Mode.
   */
  public nudgeSelection(dx: number, dy: number, dz: number): boolean {
    const state = useEditorStore.getState();

    if (state.mode === "OBJECT") {
      const targets = this.sceneManager.getTopLevelSelectedObjects();
      if (targets.length === 0) return false;

      const worldPos = new THREE.Vector3();
      for (const obj of targets) {
        obj.updateWorldMatrix(true, false);
        obj.getWorldPosition(worldPos);
        worldPos.x += dx;
        worldPos.y += dy;
        worldPos.z += dz;
        if (obj.parent) {
          obj.position.copy(obj.parent.worldToLocal(worldPos));
        } else {
          obj.position.copy(worldPos);
        }
      }

      this.sceneManager.syncSelectedTransform();
      this.sceneManager.pushHistory();
      this.refreshHelpers();
      return true;
    }

    if (state.mode === "EDIT") {
      const selectedObj = this.sceneManager.getObjectById(state.selectedId);
      if (!(selectedObj instanceof THREE.Mesh)) return false;

      selectedObj.updateWorldMatrix(true, false);
      const worldDelta = new THREE.Matrix4().makeTranslation(dx, dy, dz);
      const invMeshWorld = selectedObj.matrixWorld.clone().invert();
      const localDelta = new THREE.Matrix4()
        .multiplyMatrices(invMeshWorld, worldDelta)
        .multiply(selectedObj.matrixWorld);

      if (
        state.editSubMode === "VERTEX" &&
        this.selectedVerticesLocal.length > 0
      ) {
        GeometryEditor.transformWeldedPoints(
          selectedObj,
          this.selectedVerticesLocal,
          localDelta,
          state.mirrorX,
        );
        for (const v of this.selectedVerticesLocal) v.applyMatrix4(localDelta);
        this.resyncEditSelectionToMesh(selectedObj);
        this.sceneManager.pushHistory();
        this.refreshHelpers();
        return true;
      }

      if (state.editSubMode === "EDGE" && this.selectedEdgesLocal.length > 0) {
        const pts: THREE.Vector3[] = [];
        for (const e of this.selectedEdgesLocal) {
          pts.push(e.a, e.b);
        }
        GeometryEditor.transformWeldedPoints(
          selectedObj,
          pts,
          localDelta,
          state.mirrorX,
        );
        for (const e of this.selectedEdgesLocal) {
          e.a.applyMatrix4(localDelta);
          e.b.applyMatrix4(localDelta);
        }
        this.resyncEditSelectionToMesh(selectedObj);
        this.sceneManager.pushHistory();
        this.refreshHelpers();
        return true;
      }

      if (state.editSubMode === "FACE" && this.selectedFaceTris.length > 0) {
        const pos = selectedObj.geometry.getAttribute("position");
        const pts: THREE.Vector3[] = [];
        for (const t of this.selectedFaceTris) {
          for (let k = 0; k < 3; k++) {
            pts.push(new THREE.Vector3().fromBufferAttribute(pos, t * 3 + k));
          }
        }
        GeometryEditor.transformWeldedPoints(
          selectedObj,
          pts,
          localDelta,
          state.mirrorX,
        );
        this.sceneManager.pushHistory();
        this.refreshHelpers();
        return true;
      }
    }

    return false;
  }

  private resyncEditSelectionToMesh(mesh: THREE.Mesh) {
    const uniqueVerts = GeometryEditor.getUniqueVertices(mesh.geometry);
    const snapPt = (pt: THREE.Vector3): THREE.Vector3 | null => {
      let best: THREE.Vector3 | null = null;
      let bestDist = 0.025;
      for (const u of uniqueVerts) {
        const d = u.distanceTo(pt);
        if (d < bestDist) {
          bestDist = d;
          best = u;
        }
      }
      return best ? best.clone() : null;
    };

    if (this.selectedVerticesLocal.length > 0) {
      const next: THREE.Vector3[] = [];
      for (const v of this.selectedVerticesLocal) {
        const snapped = snapPt(v);
        if (snapped && !next.some((ex) => ex.distanceTo(snapped) < 1e-4)) {
          next.push(snapped);
        }
      }
      this.selectedVerticesLocal = next;
    }

    if (this.selectedEdgesLocal.length > 0) {
      const nextEdges: LocalEdgeSelection[] = [];
      for (const e of this.selectedEdgesLocal) {
        const sa = snapPt(e.a);
        const sb = snapPt(e.b);
        if (sa && sb && sa.distanceTo(sb) > 1e-4) {
          nextEdges.push({ a: sa, b: sb });
        }
      }
      this.selectedEdgesLocal = nextEdges;
    }
  }

  private attachEditProxyToLocalCentroid(
    mesh: THREE.Mesh,
    localCentroid: THREE.Vector3,
  ) {
    const state = useEditorStore.getState();
    mesh.updateWorldMatrix(true, false);
    const worldPt = localCentroid.clone().applyMatrix4(mesh.matrixWorld);

    this.editProxy.position.copy(worldPt);
    this.editProxy.rotation.set(0, 0, 0);
    this.editProxy.scale.set(1, 1, 1);
    this.editProxy.updateMatrixWorld(true);
    this.prevEditProxyMatrix.copy(this.editProxy.matrixWorld);

    this.sceneManager.transformControls.setMode(state.transformMode);
    this.sceneManager.transformControls.attach(this.editProxy);
    this.syncGizmoVisibility();
  }

  private handleProxyChange = () => {
    const state = useEditorStore.getState();

    // 1. Multi-Object Transform in OBJECT mode
    if (state.mode === "OBJECT" && !state.pivotMode) {
      const topLevel = this.sceneManager.getTopLevelSelectedObjects();
      if (topLevel.length <= 1) return;

      this.multiProxy.updateMatrixWorld(true);
      const deltaMatrix = new THREE.Matrix4().multiplyMatrices(
        this.multiProxy.matrixWorld,
        this.prevMultiProxyMatrix.clone().invert(),
      );

      for (const obj of topLevel) {
        obj.updateWorldMatrix(true, false);
        const nextWorld = new THREE.Matrix4().multiplyMatrices(
          deltaMatrix,
          obj.matrixWorld,
        );
        const parentInv = obj.parent
          ? obj.parent.matrixWorld.clone().invert()
          : new THREE.Matrix4();
        const nextLocal = new THREE.Matrix4().multiplyMatrices(
          parentInv,
          nextWorld,
        );
        nextLocal.decompose(obj.position, obj.quaternion, obj.scale);
      }

      this.prevMultiProxyMatrix.copy(this.multiProxy.matrixWorld);
      this.buildObjectSelectionWireframes(topLevel, "#f97316");
      return;
    }

    // 2. Edit Mode Vertex / Edge / Face Transform
    if (state.mode !== "EDIT") return;

    const selectedObj = this.sceneManager.getObjectById(state.selectedId);
    if (!(selectedObj instanceof THREE.Mesh)) return;

    selectedObj.updateWorldMatrix(true, false);
    this.editProxy.updateMatrixWorld(true);

    const worldDeltaMatrix = new THREE.Matrix4().multiplyMatrices(
      this.editProxy.matrixWorld,
      this.prevEditProxyMatrix.clone().invert(),
    );
    const invMeshWorld = selectedObj.matrixWorld.clone().invert();
    const localDeltaMatrix = new THREE.Matrix4()
      .multiplyMatrices(invMeshWorld, worldDeltaMatrix)
      .multiply(selectedObj.matrixWorld);

    if (
      state.editSubMode === "VERTEX" &&
      this.selectedVerticesLocal.length > 0
    ) {
      GeometryEditor.transformWeldedPoints(
        selectedObj,
        this.selectedVerticesLocal,
        localDeltaMatrix,
        state.mirrorX,
      );
      for (const v of this.selectedVerticesLocal) {
        v.applyMatrix4(localDeltaMatrix);
      }
      this.prevEditProxyMatrix.copy(this.editProxy.matrixWorld);
      this.rebuildVertexHandles(selectedObj);
      this.buildEditQuadWireframe(selectedObj);
    } else if (
      state.editSubMode === "EDGE" &&
      this.selectedEdgesLocal.length > 0
    ) {
      const edgePoints: THREE.Vector3[] = [];
      for (const e of this.selectedEdgesLocal) {
        edgePoints.push(e.a, e.b);
      }
      GeometryEditor.transformWeldedPoints(
        selectedObj,
        edgePoints,
        localDeltaMatrix,
        state.mirrorX,
      );
      for (const e of this.selectedEdgesLocal) {
        e.a.applyMatrix4(localDeltaMatrix);
        e.b.applyMatrix4(localDeltaMatrix);
      }
      this.prevEditProxyMatrix.copy(this.editProxy.matrixWorld);
      this.rebuildEdgeHandles(selectedObj);
      this.buildEditQuadWireframe(selectedObj);
    } else if (
      state.editSubMode === "FACE" &&
      this.selectedFaceTris.length > 0
    ) {
      const pos = selectedObj.geometry.getAttribute("position");
      const facePoints: THREE.Vector3[] = [];
      for (const t of this.selectedFaceTris) {
        if (t * 3 + 2 >= pos.count) continue;
        for (let k = 0; k < 3; k++) {
          facePoints.push(
            new THREE.Vector3().fromBufferAttribute(pos, t * 3 + k),
          );
        }
      }
      GeometryEditor.transformWeldedPoints(
        selectedObj,
        facePoints,
        localDeltaMatrix,
        state.mirrorX,
      );
      this.prevEditProxyMatrix.copy(this.editProxy.matrixWorld);
      this.showFaceOverlay(selectedObj, this.selectedFaceTris);
      this.buildEditQuadWireframe(selectedObj);
    }
  };

  // --- Public Actions Called by UI / Shortcuts ---

  public refreshHelpers() {
    const state = useEditorStore.getState();
    const topLevelSelected = this.sceneManager.getTopLevelSelectedObjects();
    const primaryObj = this.sceneManager.getObjectById(state.selectedId);

    this.clearSelectionWireframe();
    this.clearVertexHandles();
    this.clearEdgeHandles();
    this.faceHighlightMesh.visible = false;

    // Compact gizmo in Edit Mode so coordinate arrows don't crowd vertices/edges
    this.sceneManager.transformControls.setSize(
      state.mode === "EDIT" ? 0.55 : 1.0,
    );

    if (topLevelSelected.length === 0 && !primaryObj) {
      this.sceneManager.transformControls.detach();
      this.syncGizmoVisibility();
      return;
    }

    if (state.mode === "OBJECT" && state.pivotMode && primaryObj) {
      primaryObj.updateWorldMatrix(true, false);
      const worldPos = new THREE.Vector3();
      primaryObj.getWorldPosition(worldPos);
      this.pivotProxy.position.copy(worldPos);
      this.sceneManager.transformControls.setMode("translate");
      this.sceneManager.transformControls.attach(this.pivotProxy);
      this.syncGizmoVisibility();
      this.buildObjectSelectionWireframes([primaryObj], "#38bdf8");
      return;
    }

    if (state.mode === "OBJECT") {
      this.selectedVerticesLocal = [];
      this.selectedEdgesLocal = [];
      this.selectedFaceTris = [];
      this.sceneManager.transformControls.setMode(state.transformMode);

      if (topLevelSelected.length === 1) {
        this.sceneManager.transformControls.attach(topLevelSelected[0]);
      } else if (topLevelSelected.length > 1) {
        const centroid = new THREE.Vector3();
        const wp = new THREE.Vector3();
        for (const obj of topLevelSelected) {
          obj.updateWorldMatrix(true, false);
          obj.getWorldPosition(wp);
          centroid.add(wp);
        }
        centroid.divideScalar(topLevelSelected.length);

        this.multiProxy.position.copy(centroid);
        this.multiProxy.rotation.set(0, 0, 0);
        this.multiProxy.scale.set(1, 1, 1);
        this.multiProxy.updateMatrixWorld(true);
        this.prevMultiProxyMatrix.copy(this.multiProxy.matrixWorld);

        this.sceneManager.transformControls.attach(this.multiProxy);
      }

      this.syncGizmoVisibility();
      this.buildObjectSelectionWireframes(topLevelSelected, "#f97316");
      return;
    }

    if (state.mode === "EDIT") {
      if (!(primaryObj instanceof THREE.Mesh)) {
        this.sceneManager.transformControls.detach();
        this.syncGizmoVisibility();
        return;
      }

      this.buildEditQuadWireframe(primaryObj);

      if (state.editSubMode === "VERTEX") {
        this.rebuildVertexHandles(primaryObj);
        if (this.selectedVerticesLocal.length > 0) {
          const centroid = new THREE.Vector3();
          for (const v of this.selectedVerticesLocal) centroid.add(v);
          centroid.divideScalar(this.selectedVerticesLocal.length);
          this.attachEditProxyToLocalCentroid(primaryObj, centroid);
        } else {
          this.sceneManager.transformControls.detach();
          this.syncGizmoVisibility();
        }
      } else if (state.editSubMode === "EDGE") {
        this.rebuildEdgeHandles(primaryObj);
        if (this.selectedEdgesLocal.length > 0) {
          const centroid = new THREE.Vector3();
          for (const e of this.selectedEdgesLocal) {
            centroid.add(e.a).add(e.b);
          }
          centroid.divideScalar(this.selectedEdgesLocal.length * 2);
          this.attachEditProxyToLocalCentroid(primaryObj, centroid);
        } else {
          this.sceneManager.transformControls.detach();
          this.syncGizmoVisibility();
        }
      } else {
        if (this.selectedFaceTris.length > 0) {
          this.showFaceOverlay(primaryObj, this.selectedFaceTris);
          const centroid = this.computeFaceCentroid(
            primaryObj.geometry,
            this.selectedFaceTris,
          );
          this.attachEditProxyToLocalCentroid(primaryObj, centroid);
        } else {
          this.sceneManager.transformControls.detach();
          this.syncGizmoVisibility();
        }
      }
      return;
    }

    if (state.mode === "PAINT" && primaryObj) {
      this.sceneManager.transformControls.detach();
      this.syncGizmoVisibility();
      this.buildObjectSelectionWireframes([primaryObj], "#a1a1aa");
    }
  }

  public sliceSelectedMeshAxis(axis: "x" | "y" | "z") {
    const state = useEditorStore.getState();
    const selectedObj = this.sceneManager.getObjectById(state.selectedId);
    if (!(selectedObj instanceof THREE.Mesh)) return;

    GeometryEditor.sliceMeshAxis(selectedObj, axis, state.mirrorX);
    this.selectedVerticesLocal = [];
    this.selectedEdgesLocal = [];
    this.selectedFaceTris = [];
    this.sceneManager.pushHistory();
    this.refreshHelpers();
  }

  public extrudeSelectedFaces(distance = 0.25) {
    const state = useEditorStore.getState();
    const selectedObj = this.sceneManager.getObjectById(state.selectedId);
    if (
      !(selectedObj instanceof THREE.Mesh) ||
      this.selectedFaceTris.length === 0
    )
      return;

    this.selectedFaceTris = GeometryEditor.extrudeFaces(
      selectedObj,
      this.selectedFaceTris,
      distance,
      state.mirrorX,
    );
    this.sceneManager.pushHistory();
    this.refreshHelpers();
  }

  public subdivideSelectedMesh() {
    const state = useEditorStore.getState();
    const selectedObj = this.sceneManager.getObjectById(state.selectedId);
    if (!(selectedObj instanceof THREE.Mesh)) return;

    GeometryEditor.subdivideMesh(selectedObj, state.mirrorX);
    this.selectedVerticesLocal = [];
    this.selectedEdgesLocal = [];
    this.selectedFaceTris = [];
    this.sceneManager.pushHistory();
    this.refreshHelpers();
  }

  public smoothSubdivideSelectedMesh() {
    const state = useEditorStore.getState();
    const selectedObj = this.sceneManager.getObjectById(state.selectedId);
    if (!(selectedObj instanceof THREE.Mesh)) return;

    GeometryEditor.smoothSubdivideMesh(selectedObj, state.mirrorX);
    this.selectedVerticesLocal = [];
    this.selectedEdgesLocal = [];
    this.selectedFaceTris = [];
    this.sceneManager.pushHistory();
    this.refreshHelpers();
  }

  // --- Helper Rendering Internals ---

  private clearSelectionWireframe() {
    if (!this.selectionWireframeGroup) return;
    this.selectionWireframeGroup.traverse((obj) => {
      if (obj instanceof THREE.LineSegments) {
        obj.geometry.dispose();
        (obj.material as THREE.Material).dispose();
      }
    });
    this.sceneManager.helperGroup.remove(this.selectionWireframeGroup);
    this.selectionWireframeGroup = null;
  }

  private buildObjectSelectionWireframes(
    targets: THREE.Object3D[],
    hex: string,
  ) {
    this.clearSelectionWireframe();
    if (targets.length === 0) return;

    const rootHelper = new THREE.Group();

    for (const target of targets) {
      target.updateWorldMatrix(true, true);
      target.traverse((child) => {
        if (child instanceof THREE.Mesh && child.visible) {
          const edges = new THREE.EdgesGeometry(child.geometry, 15);
          const line = new THREE.LineSegments(
            edges,
            new THREE.LineBasicMaterial({ color: hex }),
          );
          line.matrixAutoUpdate = false;
          line.matrix.copy(child.matrixWorld);
          rootHelper.add(line);
        }
      });
    }

    if (rootHelper.children.length > 0) {
      this.selectionWireframeGroup = rootHelper;
      this.sceneManager.helperGroup.add(rootHelper);
    }
  }

  private buildEditQuadWireframe(mesh: THREE.Mesh) {
    this.clearSelectionWireframe();
    mesh.updateWorldMatrix(true, false);

    const linePositions = GeometryEditor.getQuadWireframePositions(
      mesh.geometry,
    );
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(linePositions, 3));

    const line = new THREE.LineSegments(
      geom,
      new THREE.LineBasicMaterial({
        color: "#e4e4e7",
        transparent: true,
        opacity: 0.72,
      }),
    );
    line.matrixAutoUpdate = false;
    line.matrix.copy(mesh.matrixWorld);

    const rootHelper = new THREE.Group();
    rootHelper.add(line);
    this.selectionWireframeGroup = rootHelper;
    this.sceneManager.helperGroup.add(rootHelper);
  }

  private clearVertexHandles() {
    while (this.vertexHandleGroup.children.length > 0) {
      const child = this.vertexHandleGroup.children[0] as THREE.Mesh;
      (child.material as THREE.Material).dispose();
      this.vertexHandleGroup.remove(child);
    }
  }

  private rebuildVertexHandles(mesh: THREE.Mesh) {
    this.clearVertexHandles();
    mesh.updateWorldMatrix(true, false);
    const uniqueVerts = GeometryEditor.getUniqueVertices(mesh.geometry);
    const { mirrorX, xrayVertices } = useEditorStore.getState();

    for (const v of uniqueVerts) {
      const isSelected = this.selectedVerticesLocal.some(
        (sel) => v.distanceTo(sel) < 1e-4,
      );
      const isMirroredPartner =
        !isSelected &&
        mirrorX &&
        Math.abs(v.x) > 1e-4 &&
        this.selectedVerticesLocal.some(
          (sel) =>
            Math.abs(v.x - -sel.x) < 1e-4 &&
            Math.abs(v.y - sel.y) < 1e-4 &&
            Math.abs(v.z - sel.z) < 1e-4,
        );

      const mat = new THREE.MeshBasicMaterial({
        color: isSelected
          ? "#f97316"
          : isMirroredPartner
            ? "#fbbf24"
            : "#38bdf8",
        depthTest: !xrayVertices && !isSelected,
      });
      const sphere = new THREE.Mesh(this.vertexSphereGeom, mat);
      sphere.position.copy(v).applyMatrix4(mesh.matrixWorld);
      sphere.userData.localPos = v.clone();
      sphere.renderOrder = isSelected ? 1001 : 998;
      this.vertexHandleGroup.add(sphere);
    }
  }

  private clearEdgeHandles() {
    while (this.edgeHandleGroup.children.length > 0) {
      const child = this.edgeHandleGroup.children[0] as THREE.Mesh;
      (child.material as THREE.Material).dispose();
      this.edgeHandleGroup.remove(child);
    }
  }

  private rebuildEdgeHandles(mesh: THREE.Mesh) {
    this.clearEdgeHandles();
    mesh.updateWorldMatrix(true, false);
    const quadEdges: QuadEdge[] = GeometryEditor.getUniqueQuadEdges(
      mesh.geometry,
    );
    const { mirrorX, xrayVertices } = useEditorStore.getState();
    const up = new THREE.Vector3(0, 1, 0);

    for (const edge of quadEdges) {
      const wA = edge.a.clone().applyMatrix4(mesh.matrixWorld);
      const wB = edge.b.clone().applyMatrix4(mesh.matrixWorld);
      const dir = wB.clone().sub(wA);
      const len = dir.length();
      if (len < 1e-5) continue;

      const isSelected = this.selectedEdgesLocal.some(
        (sel) =>
          (sel.a.distanceTo(edge.a) < 1e-4 &&
            sel.b.distanceTo(edge.b) < 1e-4) ||
          (sel.a.distanceTo(edge.b) < 1e-4 && sel.b.distanceTo(edge.a) < 1e-4),
      );

      const isMirroredPartner =
        !isSelected &&
        mirrorX &&
        this.selectedEdgesLocal.some((sel) => {
          const mA = new THREE.Vector3(-sel.a.x, sel.a.y, sel.a.z);
          const mB = new THREE.Vector3(-sel.b.x, sel.b.y, sel.b.z);
          return (
            (mA.distanceTo(edge.a) < 1e-4 && mB.distanceTo(edge.b) < 1e-4) ||
            (mA.distanceTo(edge.b) < 1e-4 && mB.distanceTo(edge.a) < 1e-4)
          );
        });

      const mat = new THREE.MeshBasicMaterial({
        color: isSelected
          ? "#f97316"
          : isMirroredPartner
            ? "#fbbf24"
            : "#38bdf8",
        transparent: !isSelected,
        opacity: isSelected ? 1 : 0.65,
        depthTest: !xrayVertices && !isSelected,
      });

      const cyl = new THREE.Mesh(this.edgeCylinderGeom, mat);
      cyl.position.copy(wA).add(wB).multiplyScalar(0.5);
      cyl.scale.set(isSelected ? 1.35 : 0.85, len, isSelected ? 1.35 : 0.85);
      cyl.quaternion.setFromUnitVectors(up, dir.normalize());
      cyl.userData.edgeA = edge.a.clone();
      cyl.userData.edgeB = edge.b.clone();
      cyl.renderOrder = isSelected ? 1001 : 997;

      this.edgeHandleGroup.add(cyl);
    }
  }

  private showFaceOverlay(mesh: THREE.Mesh, triIndices: number[]) {
    mesh.updateWorldMatrix(true, false);
    const pos = mesh.geometry.getAttribute("position");
    const overlayPositions: number[] = [];

    for (const t of triIndices) {
      if (t * 3 + 2 >= pos.count) continue;
      for (let k = 0; k < 3; k++) {
        const v = new THREE.Vector3()
          .fromBufferAttribute(pos, t * 3 + k)
          .applyMatrix4(mesh.matrixWorld);
        overlayPositions.push(v.x, v.y, v.z);
      }
    }

    this.faceHighlightMesh.geometry.dispose();
    const geom = new THREE.BufferGeometry();
    geom.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(overlayPositions, 3),
    );
    this.faceHighlightMesh.geometry = geom;
    this.faceHighlightMesh.visible = overlayPositions.length > 0;
  }

  private computeFaceCentroid(
    geom: THREE.BufferGeometry,
    triIndices: number[],
  ): THREE.Vector3 {
    const pos = geom.getAttribute("position");
    const sum = new THREE.Vector3();
    let count = 0;
    for (const t of triIndices) {
      if (t * 3 + 2 >= pos.count) continue;
      for (let k = 0; k < 3; k++) {
        sum.x += pos.getX(t * 3 + k);
        sum.y += pos.getY(t * 3 + k);
        sum.z += pos.getZ(t * 3 + k);
        count++;
      }
    }
    return count > 0 ? sum.divideScalar(count) : sum;
  }
}
