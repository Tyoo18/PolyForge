import * as THREE from "three";
import { SceneManager } from "./SceneManager";
import { GeometryEditor } from "./GeometryEditor";
import { ColorManager } from "./ColorManager";
import { useEditorStore } from "../store/useEditorStore";

export class InteractionManager {
  private sceneManager: SceneManager;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private pointerDownPos = new THREE.Vector2();

  // Visual Helpers
  private selectionWireframeGroup: THREE.Group | null = null;
  private faceHighlightMesh: THREE.Mesh;
  private vertexHandleGroup: THREE.Group;
  private vertexSphereGeom = new THREE.SphereGeometry(0.045, 8, 8);

  // Proxies for Gizmo attachment in Multi-Object, Edit & Pivot modes
  private multiProxy = new THREE.Object3D();
  private prevMultiProxyMatrix = new THREE.Matrix4();
  private editProxy = new THREE.Object3D();
  private pivotProxy = new THREE.Object3D();
  private prevProxyLocalPos = new THREE.Vector3();

  // Active Edit Selections
  private selectedVertexLocal: THREE.Vector3 | null = null;
  private selectedFaceTris: number[] = [];

  constructor(sceneManager: SceneManager) {
    this.sceneManager = sceneManager;

    // Face highlight overlay
    const highlightGeom = new THREE.BufferGeometry();
    const highlightMat = new THREE.MeshBasicMaterial({
      color: "#f97316",
      transparent: true,
      opacity: 0.38,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this.faceHighlightMesh = new THREE.Mesh(highlightGeom, highlightMat);
    this.faceHighlightMesh.visible = false;
    this.faceHighlightMesh.renderOrder = 999;
    this.sceneManager.helperGroup.add(this.faceHighlightMesh);

    // Vertex handles container
    this.vertexHandleGroup = new THREE.Group();
    this.sceneManager.helperGroup.add(this.vertexHandleGroup);

    // Attach proxies to scene
    this.sceneManager.scene.add(this.multiProxy);
    this.sceneManager.scene.add(this.editProxy);
    this.sceneManager.scene.add(this.pivotProxy);

    // Listen to TransformControls updates for Multi-Object, Edit & Pivot proxies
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
    this.vertexSphereGeom.dispose();
    this.faceHighlightMesh.geometry.dispose();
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
        // Double-click or Alt+Click selects parent Group if nested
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

    // 2. EDIT MODE
    if (state.mode === "EDIT") {
      const selectedObj = this.sceneManager.getObjectById(state.selectedId);
      if (!(selectedObj instanceof THREE.Mesh)) return;

      if (state.editSubMode === "VERTEX") {
        const handleHits = this.raycaster.intersectObjects(
          this.vertexHandleGroup.children,
          false,
        );
        if (handleHits.length > 0) {
          const localPt = handleHits[0].object.userData
            .localPos as THREE.Vector3;
          this.selectedVertexLocal = localPt.clone();
          this.selectedFaceTris = [];
          this.attachEditProxyToLocalPoint(selectedObj, localPt);
          this.refreshHelpers();
        }
      } else if (state.editSubMode === "FACE") {
        const meshHits = this.raycaster.intersectObject(selectedObj, false);
        if (meshHits.length > 0 && meshHits[0].faceIndex != null) {
          const tris = GeometryEditor.getConnectedQuadTriangles(
            selectedObj.geometry,
            meshHits[0].faceIndex,
          );
          this.selectedFaceTris = tris;
          this.selectedVertexLocal = null;

          const centroid = this.computeFaceCentroid(selectedObj.geometry, tris);
          this.attachEditProxyToLocalPoint(selectedObj, centroid);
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
   * Selects all top-level scene objects whose projected 3D bounding box intersects
   * the 2D screen marquee rectangle.
   */
  public boxSelect(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    additive: boolean,
  ) {
    const state = useEditorStore.getState();
    if (state.mode !== "OBJECT") return;

    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2);
    const maxY = Math.max(y1, y2);

    const rect = this.sceneManager.renderer.domElement.getBoundingClientRect();
    this.sceneManager.camera.updateMatrixWorld();

    const matchedIds: string[] = [];
    const box = new THREE.Box3();
    const projected = new THREE.Vector3();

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

      let hit = false;
      for (const pt of samplePoints) {
        projected.copy(pt).project(this.sceneManager.camera);
        if (projected.z > 1) continue;
        const sx = ((projected.x + 1) / 2) * rect.width + rect.left;
        const sy = ((-projected.y + 1) / 2) * rect.height + rect.top;
        if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) {
          hit = true;
          break;
        }
      }

      if (hit) {
        matchedIds.push(child.userData.id);
      }
    }

    if (additive) {
      this.sceneManager.selectMultiple([...state.selectedIds, ...matchedIds]);
    } else {
      this.sceneManager.selectMultiple(matchedIds);
    }
    this.refreshHelpers();
  }

  private attachEditProxyToLocalPoint(
    mesh: THREE.Mesh,
    localPt: THREE.Vector3,
  ) {
    mesh.updateWorldMatrix(true, false);
    const worldPt = localPt.clone().applyMatrix4(mesh.matrixWorld);
    this.editProxy.position.copy(worldPt);
    this.editProxy.rotation.set(0, 0, 0);
    this.editProxy.scale.set(1, 1, 1);
    this.prevProxyLocalPos.copy(localPt);

    this.sceneManager.transformControls.setMode("translate");
    this.sceneManager.transformControls.attach(this.editProxy);
  }

  private handleProxyChange = () => {
    const state = useEditorStore.getState();

    // Multi-Object Transform in OBJECT mode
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
      this.buildSelectionWireframes(topLevel, "#f97316");
      return;
    }

    // Edit Mode Vertex / Face pulling
    if (state.mode !== "EDIT") return;

    const selectedObj = this.sceneManager.getObjectById(state.selectedId);
    if (!(selectedObj instanceof THREE.Mesh)) return;

    selectedObj.updateWorldMatrix(true, false);
    const currentLocal = selectedObj.worldToLocal(
      this.editProxy.position.clone(),
    );
    const localDelta = currentLocal.clone().sub(this.prevProxyLocalPos);

    if (localDelta.lengthSq() < 1e-10) return;

    if (state.editSubMode === "VERTEX" && this.selectedVertexLocal) {
      GeometryEditor.translateWeldedPoints(
        selectedObj.geometry,
        [this.selectedVertexLocal],
        localDelta,
        state.mirrorX,
      );
      this.selectedVertexLocal.add(localDelta);
      this.prevProxyLocalPos.copy(currentLocal);
      this.rebuildVertexHandles(selectedObj);
    } else if (
      state.editSubMode === "FACE" &&
      this.selectedFaceTris.length > 0
    ) {
      const pos = selectedObj.geometry.getAttribute("position");
      const facePoints: THREE.Vector3[] = [];
      for (const t of this.selectedFaceTris) {
        for (let k = 0; k < 3; k++) {
          facePoints.push(
            new THREE.Vector3().fromBufferAttribute(pos, t * 3 + k),
          );
        }
      }
      GeometryEditor.translateWeldedPoints(
        selectedObj.geometry,
        facePoints,
        localDelta,
        state.mirrorX,
      );
      this.prevProxyLocalPos.copy(currentLocal);
      this.showFaceOverlay(selectedObj, this.selectedFaceTris);
    }
  };

  // --- Public Actions Called by UI / Shortcuts ---

  public refreshHelpers() {
    const state = useEditorStore.getState();
    const topLevelSelected = this.sceneManager.getTopLevelSelectedObjects();
    const primaryObj = this.sceneManager.getObjectById(state.selectedId);

    this.clearSelectionWireframe();
    this.clearVertexHandles();
    this.faceHighlightMesh.visible = false;

    if (topLevelSelected.length === 0 && !primaryObj) {
      this.sceneManager.transformControls.detach();
      return;
    }

    // Pivot Mode handling (single selection)
    if (state.mode === "OBJECT" && state.pivotMode && primaryObj) {
      primaryObj.updateWorldMatrix(true, false);
      const worldPos = new THREE.Vector3();
      primaryObj.getWorldPosition(worldPos);
      this.pivotProxy.position.copy(worldPos);
      this.sceneManager.transformControls.setMode("translate");
      this.sceneManager.transformControls.attach(this.pivotProxy);
      this.buildSelectionWireframes([primaryObj], "#38bdf8");
      return;
    }

    if (state.mode === "OBJECT") {
      this.selectedVertexLocal = null;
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

      this.buildSelectionWireframes(topLevelSelected, "#f97316");
      return;
    }

    if (state.mode === "EDIT") {
      if (!(primaryObj instanceof THREE.Mesh)) {
        this.sceneManager.transformControls.detach();
        return;
      }
      this.buildSelectionWireframes([primaryObj], "#52525b");

      if (state.editSubMode === "VERTEX") {
        this.rebuildVertexHandles(primaryObj);
        if (this.selectedVertexLocal) {
          this.attachEditProxyToLocalPoint(
            primaryObj,
            this.selectedVertexLocal,
          );
        } else {
          this.sceneManager.transformControls.detach();
        }
      } else {
        if (this.selectedFaceTris.length > 0) {
          this.showFaceOverlay(primaryObj, this.selectedFaceTris);
          const centroid = this.computeFaceCentroid(
            primaryObj.geometry,
            this.selectedFaceTris,
          );
          this.attachEditProxyToLocalPoint(primaryObj, centroid);
        } else {
          this.sceneManager.transformControls.detach();
        }
      }
      return;
    }

    if (state.mode === "PAINT" && primaryObj) {
      this.sceneManager.transformControls.detach();
      this.buildSelectionWireframes([primaryObj], "#a1a1aa");
    }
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

    GeometryEditor.subdivideMesh(selectedObj);
    this.selectedVertexLocal = null;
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

  /**
   * Renders accurate world-space wireframes for one or multiple selected objects/groups
   * inside a neutral origin container (fixing the double-transform bug on Groups).
   */
  private buildSelectionWireframes(targets: THREE.Object3D[], hex: string) {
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

    for (const v of uniqueVerts) {
      const isSelected =
        this.selectedVertexLocal &&
        v.distanceTo(this.selectedVertexLocal) < 1e-4;
      const mat = new THREE.MeshBasicMaterial({
        color: isSelected ? "#f97316" : "#38bdf8",
        depthTest: false,
      });
      const sphere = new THREE.Mesh(this.vertexSphereGeom, mat);
      sphere.position.copy(v).applyMatrix4(mesh.matrixWorld);
      sphere.userData.localPos = v.clone();
      sphere.renderOrder = 1000;
      this.vertexHandleGroup.add(sphere);
    }
  }

  private showFaceOverlay(mesh: THREE.Mesh, triIndices: number[]) {
    mesh.updateWorldMatrix(true, false);
    const pos = mesh.geometry.getAttribute("position");
    const overlayPositions: number[] = [];

    for (const t of triIndices) {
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
