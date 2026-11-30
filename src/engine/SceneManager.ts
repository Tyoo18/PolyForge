import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import type {
  PrimitiveType,
  SceneNodeData,
  SerializedNode,
  TransformMode,
  TransformValues,
} from "../types/editor";
import { useEditorStore } from "../store/useEditorStore";

export class SceneManager {
  public scene: THREE.Scene;
  public camera: THREE.PerspectiveCamera;
  public renderer: THREE.WebGLRenderer;
  public orbitControls: OrbitControls;
  public transformControls: TransformControls;
  public assetRoot: THREE.Group;
  public helperGroup: THREE.Group;

  private container: HTMLElement;
  private objectMap = new Map<string, THREE.Object3D>();
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private animationFrameId = 0;
  private onTransformEndCallback?: () => void;

  constructor(container: HTMLElement) {
    this.container = container;

    // 1. Scene & Background
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#141417");

    // 2. Camera
    const width = container.clientWidth || 800;
    const height = container.clientHeight || 600;
    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 1000);
    this.camera.position.set(5, 4, 6);

    // 3. Renderer
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    // 4. Lighting
    const hemiLight = new THREE.HemisphereLight("#ffffff", "#3f3f46", 1.1);
    hemiLight.position.set(0, 20, 0);
    this.scene.add(hemiLight);

    const dirLight = new THREE.DirectionalLight("#ffffff", 1.4);
    dirLight.position.set(8, 14, 10);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(1024, 1024);
    this.scene.add(dirLight);

    // 5. Grid & Axis Reference
    const gridHelper = new THREE.GridHelper(20, 20, "#3f3f46", "#27272a");
    this.scene.add(gridHelper);

    const axesHelper = new THREE.AxesHelper(1.5);
    this.scene.add(axesHelper);

    // 6. Asset Root & Helper Containers
    this.assetRoot = new THREE.Group();
    this.assetRoot.name = "AssetRoot";
    this.scene.add(this.assetRoot);

    this.helperGroup = new THREE.Group();
    this.helperGroup.name = "EditorHelpers";
    this.scene.add(this.helperGroup);

    // 7. OrbitControls
    this.orbitControls = new OrbitControls(
      this.camera,
      this.renderer.domElement,
    );
    this.orbitControls.enableDamping = true;
    this.orbitControls.dampingFactor = 0.08;

    // 8. TransformControls
    this.transformControls = new TransformControls(
      this.camera,
      this.renderer.domElement,
    );
    const gizmo =
      typeof (
        this.transformControls as unknown as {
          getHelper?: () => THREE.Object3D;
        }
      ).getHelper === "function"
        ? (
            this.transformControls as unknown as {
              getHelper: () => THREE.Object3D;
            }
          ).getHelper()
        : (this.transformControls as unknown as THREE.Object3D);
    this.scene.add(gizmo);

    this.transformControls.addEventListener("dragging-changed", (event) => {
      this.orbitControls.enabled = !event.value;
      if (!event.value) {
        this.pushHistory();
        this.syncSelectedTransform();
        this.onTransformEndCallback?.();
      }
    });

    this.transformControls.addEventListener("objectChange", () => {
      this.syncSelectedTransform();
    });

    this.applySnapSettings();
    window.addEventListener("resize", this.handleResize);
    this.animate();
  }

  public setOnTransformEnd(cb: () => void) {
    this.onTransformEndCallback = cb;
  }

  private handleResize = () => {
    if (!this.container) return;
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  };

  private animate = () => {
    this.animationFrameId = requestAnimationFrame(this.animate);
    this.orbitControls.update();
    this.renderer.render(this.scene, this.camera);
  };

  public dispose() {
    cancelAnimationFrame(this.animationFrameId);
    window.removeEventListener("resize", this.handleResize);
    this.orbitControls.dispose();
    this.transformControls.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  // --- Geometry & Primitive Factory ---

  public prepareLowPolyGeometry(
    rawGeom: THREE.BufferGeometry,
    hexColor = "#e4e4e7",
  ): THREE.BufferGeometry {
    const geom = rawGeom.index ? rawGeom.toNonIndexed() : rawGeom.clone();
    geom.computeVertexNormals();

    const posAttr = geom.getAttribute("position");
    const colors = new Float32Array(posAttr.count * 3);
    const color = new THREE.Color(hexColor);

    for (let i = 0; i < posAttr.count; i++) {
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }
    geom.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    return geom;
  }

  public createMaterial(): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.08,
      flatShading: true,
    });
  }

  public addPrimitive(
    type: PrimitiveType,
    parentId?: string | null,
  ): THREE.Mesh {
    let rawGeom: THREE.BufferGeometry;
    switch (type) {
      case "box":
        rawGeom = new THREE.BoxGeometry(1, 1, 1);
        break;
      case "cylinder":
        rawGeom = new THREE.CylinderGeometry(0.5, 0.5, 1, 8);
        break;
      case "cone":
        rawGeom = new THREE.ConeGeometry(0.5, 1, 8);
        break;
      case "plane":
        rawGeom = new THREE.PlaneGeometry(1, 1);
        rawGeom.rotateX(-Math.PI / 2);
        break;
    }

    const activeColor = useEditorStore.getState().activeColor;
    const geom = this.prepareLowPolyGeometry(rawGeom, activeColor);
    const mesh = new THREE.Mesh(geom, this.createMaterial());
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const id = crypto.randomUUID();
    mesh.userData.id = id;
    mesh.name = `${type.charAt(0).toUpperCase() + type.slice(1)}_${this.objectMap.size + 1}`;
    mesh.position.set(0, type === "plane" ? 0.01 : 0.5, 0);

    const parent = this.resolveParent(parentId);
    parent.add(mesh);
    this.objectMap.set(id, mesh);

    this.selectObject(id);
    this.syncOutliner();
    this.pushHistory();
    return mesh;
  }

  public createGroup(name?: string, parentId?: string | null): THREE.Group {
    const group = new THREE.Group();
    const id = crypto.randomUUID();
    group.userData.id = id;
    group.name = name || `Group_${this.objectMap.size + 1}`;

    const parent = this.resolveParent(parentId);
    parent.add(group);
    this.objectMap.set(id, group);

    this.selectObject(id);
    this.syncOutliner();
    this.pushHistory();
    return group;
  }

  private resolveParent(parentId?: string | null): THREE.Object3D {
    if (!parentId) return this.assetRoot;
    const candidate = this.objectMap.get(parentId);
    if (!candidate) return this.assetRoot;
    if (candidate instanceof THREE.Group) return candidate;
    return candidate.parent || this.assetRoot;
  }

  // --- Selection, Hierarchy & Transform Controls ---

  public getObjectById(id: string | null): THREE.Object3D | null {
    if (!id) return null;
    return this.objectMap.get(id) || null;
  }

  public getAllMeshes(): THREE.Mesh[] {
    const meshes: THREE.Mesh[] = [];
    this.assetRoot.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.visible) {
        meshes.push(obj);
      }
    });
    return meshes;
  }

  public selectObject(id: string | null) {
    const store = useEditorStore.getState();
    store.setSelectedId(id);

    const obj = this.getObjectById(id);
    if (obj && store.mode === "OBJECT") {
      this.transformControls.attach(obj);
    } else {
      this.transformControls.detach();
    }
    this.syncSelectedTransform();
  }

  public setTransformGizmoMode(mode: TransformMode) {
    this.transformControls.setMode(mode);
  }

  public applySnapSettings() {
    const { snapEnabled, snapSize } = useEditorStore.getState();
    if (snapEnabled) {
      this.transformControls.setTranslationSnap(snapSize);
      this.transformControls.setRotationSnap(THREE.MathUtils.degToRad(15));
      this.transformControls.setScaleSnap(snapSize);
    } else {
      this.transformControls.setTranslationSnap(null);
      this.transformControls.setRotationSnap(null);
      this.transformControls.setScaleSnap(null);
    }
  }

  public updateSelectedTransform(
    axis: "position" | "rotation" | "scale",
    values: [number, number, number],
  ) {
    const id = useEditorStore.getState().selectedId;
    const obj = this.getObjectById(id);
    if (!obj) return;

    if (axis === "position") {
      obj.position.set(...values);
    } else if (axis === "scale") {
      obj.scale.set(
        Math.max(0.01, values[0]),
        Math.max(0.01, values[1]),
        Math.max(0.01, values[2]),
      );
    } else if (axis === "rotation") {
      obj.rotation.set(
        THREE.MathUtils.degToRad(values[0]),
        THREE.MathUtils.degToRad(values[1]),
        THREE.MathUtils.degToRad(values[2]),
      );
    }
    this.syncSelectedTransform();
    this.pushHistory();
  }

  public syncSelectedTransform() {
    const id = useEditorStore.getState().selectedId;
    const obj = this.getObjectById(id);
    if (!obj) {
      useEditorStore.getState().setSelectedTransform(null);
      return;
    }

    const round = (n: number) => Math.round(n * 1000) / 1000;
    const transform: TransformValues = {
      position: [
        round(obj.position.x),
        round(obj.position.y),
        round(obj.position.z),
      ],
      rotation: [
        round(THREE.MathUtils.radToDeg(obj.rotation.x)),
        round(THREE.MathUtils.radToDeg(obj.rotation.y)),
        round(THREE.MathUtils.radToDeg(obj.rotation.z)),
      ],
      scale: [round(obj.scale.x), round(obj.scale.y), round(obj.scale.z)],
    };
    useEditorStore.getState().setSelectedTransform(transform);
  }

  public renameNode(id: string, newName: string) {
    const obj = this.getObjectById(id);
    if (!obj || !newName.trim()) return;
    obj.name = newName.trim();
    this.syncOutliner();
    this.pushHistory();
  }

  public toggleVisibility(id: string) {
    const obj = this.getObjectById(id);
    if (!obj) return;
    obj.visible = !obj.visible;
    this.syncOutliner();
  }

  public reparentNode(nodeId: string, targetGroupId: string | null) {
    const node = this.getObjectById(nodeId);
    if (!node || nodeId === targetGroupId) return;

    const targetParent = targetGroupId
      ? this.getObjectById(targetGroupId)
      : this.assetRoot;
    if (!targetParent || !(targetParent instanceof THREE.Group)) return;

    // Prevent circular parenting (moving parent inside its own descendant)
    let check: THREE.Object3D | null = targetParent;
    while (check) {
      if (check === node) return;
      check = check.parent;
    }

    targetParent.attach(node); // Preserves world transform cleanly
    this.syncOutliner();
    this.syncSelectedTransform();
    this.pushHistory();
  }

  public deleteNode(id: string) {
    const obj = this.getObjectById(id);
    if (!obj) return;

    if (this.transformControls.object === obj) {
      this.transformControls.detach();
    }

    obj.traverse((child) => {
      if (child.userData.id) {
        this.objectMap.delete(child.userData.id);
      }
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose());
        } else {
          child.material.dispose();
        }
      }
    });

    obj.parent?.remove(obj);
    if (useEditorStore.getState().selectedId === id) {
      this.selectObject(null);
    }
    this.syncOutliner();
    this.pushHistory();
  }

  public syncOutliner() {
    const buildTree = (parent: THREE.Object3D): SceneNodeData[] => {
      const result: SceneNodeData[] = [];
      for (const child of parent.children) {
        if (!child.userData.id) continue;
        result.push({
          id: child.userData.id,
          name: child.name,
          type: child instanceof THREE.Group ? "group" : "mesh",
          visible: child.visible,
          children: buildTree(child),
        });
      }
      return result;
    };

    useEditorStore.getState().setNodes(buildTree(this.assetRoot));
  }

  // --- Undo / Redo Snapshot Stack ---

  private serializeTree(parent: THREE.Object3D): SerializedNode[] {
    const list: SerializedNode[] = [];
    for (const child of parent.children) {
      if (!child.userData.id) continue;
      const entry: SerializedNode = {
        id: child.userData.id,
        name: child.name,
        type: child instanceof THREE.Group ? "group" : "mesh",
        visible: child.visible,
        position: [child.position.x, child.position.y, child.position.z],
        rotation: [child.rotation.x, child.rotation.y, child.rotation.z],
        scale: [child.scale.x, child.scale.y, child.scale.z],
        children: this.serializeTree(child),
      };

      if (child instanceof THREE.Mesh) {
        const pos = child.geometry.getAttribute("position");
        const norm = child.geometry.getAttribute("normal");
        const col = child.geometry.getAttribute("color");
        entry.geometry = {
          positions: Array.from(pos.array),
          normals: norm ? Array.from(norm.array) : [],
          colors: col ? Array.from(col.array) : [],
        };
      }
      list.push(entry);
    }
    return list;
  }

  private restoreTree(nodes: SerializedNode[], parent: THREE.Object3D) {
    for (const item of nodes) {
      let obj: THREE.Object3D;
      if (item.type === "group") {
        obj = new THREE.Group();
      } else {
        const geom = new THREE.BufferGeometry();
        if (item.geometry) {
          geom.setAttribute(
            "position",
            new THREE.Float32BufferAttribute(item.geometry.positions, 3),
          );
          if (item.geometry.normals.length > 0) {
            geom.setAttribute(
              "normal",
              new THREE.Float32BufferAttribute(item.geometry.normals, 3),
            );
          } else {
            geom.computeVertexNormals();
          }
          if (item.geometry.colors.length > 0) {
            geom.setAttribute(
              "color",
              new THREE.Float32BufferAttribute(item.geometry.colors, 3),
            );
          }
        }
        const mesh = new THREE.Mesh(geom, this.createMaterial());
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        obj = mesh;
      }

      obj.userData.id = item.id;
      obj.name = item.name;
      obj.visible = item.visible;
      obj.position.set(...item.position);
      obj.rotation.set(...item.rotation);
      obj.scale.set(...item.scale);

      parent.add(obj);
      this.objectMap.set(item.id, obj);
      this.restoreTree(item.children, obj);
    }
  }

  public pushHistory() {
    const snapshot = JSON.stringify(this.serializeTree(this.assetRoot));
    if (this.undoStack[this.undoStack.length - 1] === snapshot) return;
    this.undoStack.push(snapshot);
    if (this.undoStack.length > 35) this.undoStack.shift();
    this.redoStack = [];
    this.updateHistoryFlags();
  }

  public undo() {
    if (this.undoStack.length <= 1) return;
    const current = this.undoStack.pop()!;
    this.redoStack.push(current);
    const prev = this.undoStack[this.undoStack.length - 1];
    this.loadSnapshot(prev);
  }

  public redo() {
    if (this.redoStack.length === 0) return;
    const next = this.redoStack.pop()!;
    this.undoStack.push(next);
    this.loadSnapshot(next);
  }

  private loadSnapshot(json: string) {
    this.transformControls.detach();
    while (this.assetRoot.children.length > 0) {
      const child = this.assetRoot.children[0];
      child.traverse((c) => {
        if (c instanceof THREE.Mesh) c.geometry.dispose();
      });
      this.assetRoot.remove(child);
    }
    this.objectMap.clear();

    const parsed: SerializedNode[] = JSON.parse(json);
    this.restoreTree(parsed, this.assetRoot);
    this.syncOutliner();

    const selectedId = useEditorStore.getState().selectedId;
    if (selectedId && this.objectMap.has(selectedId)) {
      this.selectObject(selectedId);
    } else {
      this.selectObject(null);
    }
    this.updateHistoryFlags();
  }

  private updateHistoryFlags() {
    useEditorStore
      .getState()
      .setHistoryFlags(this.undoStack.length > 1, this.redoStack.length > 0);
  }
}
