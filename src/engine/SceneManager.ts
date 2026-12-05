import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type {
  BooleanOperation,
  CameraViewPreset,
  PrimitiveParams,
  PrimitiveType,
  ReferenceSlot,
  SceneNodeData,
  SerializedNode,
  TransformMode,
  TransformValues,
} from "../types/editor";
import { useEditorStore } from "../store/useEditorStore";
import { GeometryEditor } from "./GeometryEditor";

export class SceneManager {
  public scene: THREE.Scene;
  public perspCamera: THREE.PerspectiveCamera;
  public orthoCamera: THREE.OrthographicCamera;
  public camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  public renderer: THREE.WebGLRenderer;
  public orbitControls: OrbitControls;
  public transformControls: TransformControls;
  public assetRoot: THREE.Group;
  public helperGroup: THREE.Group;

  private container: HTMLElement;
  private orthoFrustumSize = 4.2;
  private objectMap = new Map<string, THREE.Object3D>();
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private animationFrameId = 0;
  private onTransformEndCallback?: () => void;

  // Orthographic Reference Blueprints (stored in helperGroup so excluded from .glb export)
  private textureLoader = new THREE.TextureLoader();
  private refMeshes: Record<ReferenceSlot, THREE.Mesh | null> = {
    front: null,
    side: null,
  };
  private refAspects: Record<ReferenceSlot, number> = {
    front: 1,
    side: 1,
  };

  constructor(container: HTMLElement) {
    this.container = container;

    // 1. Scene & Background
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#141417");

    // 2. Perspective & Orthographic Cameras
    const width = container.clientWidth || 800;
    const height = container.clientHeight || 600;
    const aspect = width / height;

    this.perspCamera = new THREE.PerspectiveCamera(45, aspect, 0.1, 1000);
    this.perspCamera.position.set(5, 4, 6);

    const halfH = this.orthoFrustumSize * 0.5;
    const halfW = halfH * aspect;
    this.orthoCamera = new THREE.OrthographicCamera(
      -halfW,
      halfW,
      halfH,
      -halfH,
      0.1,
      1000,
    );
    this.orthoCamera.position.set(0, 1, 12);

    this.camera = this.perspCamera;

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
      this.perspCamera,
      this.renderer.domElement,
    );
    this.orbitControls.enableDamping = true;
    this.orbitControls.dampingFactor = 0.08;

    // 8. TransformControls
    this.transformControls = new TransformControls(
      this.perspCamera,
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
    const aspect = width / height;

    this.perspCamera.aspect = aspect;
    this.perspCamera.updateProjectionMatrix();

    const halfH = this.orthoFrustumSize * 0.5;
    const halfW = halfH * aspect;
    this.orthoCamera.left = -halfW;
    this.orthoCamera.right = halfW;
    this.orthoCamera.top = halfH;
    this.orthoCamera.bottom = -halfH;
    this.orthoCamera.updateProjectionMatrix();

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
    this.clearReferenceImage("front");
    this.clearReferenceImage("side");
    this.orbitControls.dispose();
    this.transformControls.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  // --- Camera View Presets (Perspective vs True Orthographic Front/Side/Top) ---

  public setCameraView(preset: CameraViewPreset) {
    useEditorStore.getState().setCameraView(preset);

    const focus = new THREE.Vector3(0, 0.9, 0);
    const selectedObj = this.getObjectById(
      useEditorStore.getState().selectedId,
    );
    if (selectedObj) {
      selectedObj.updateWorldMatrix(true, true);
      const box = new THREE.Box3().setFromObject(selectedObj);
      if (!box.isEmpty()) {
        box.getCenter(focus);
      }
    }

    if (preset === "PERSP") {
      this.camera = this.perspCamera;
      this.orbitControls.object = this.perspCamera;
      this.orbitControls.enableRotate = true;
      this.orbitControls.mouseButtons = {
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.PAN,
      };
      this.transformControls.camera = this.perspCamera;
    } else {
      this.camera = this.orthoCamera;
      this.orthoCamera.zoom = 1;
      this.orthoCamera.updateProjectionMatrix();

      if (preset === "FRONT") {
        this.orthoCamera.position.set(focus.x, focus.y, focus.z + 12);
      } else if (preset === "SIDE") {
        this.orthoCamera.position.set(focus.x + 12, focus.y, focus.z);
      } else if (preset === "TOP") {
        this.orthoCamera.position.set(focus.x, focus.y + 12, focus.z);
      }

      this.orbitControls.target.copy(focus);
      this.orthoCamera.lookAt(focus);
      this.orbitControls.object = this.orthoCamera;
      this.orbitControls.enableRotate = false;
      this.orbitControls.mouseButtons = {
        LEFT: THREE.MOUSE.PAN,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.PAN,
      };
      this.transformControls.camera = this.orthoCamera;
    }

    this.orbitControls.update();
    this.syncReferencePlanes();
  }

  // --- Reference Image Blueprints (Front XY & Side YZ) ---

  public setReferenceImage(slot: ReferenceSlot, imageUrl: string | null) {
    this.clearReferenceImage(slot);
    useEditorStore
      .getState()
      .updateReferencePlane(slot, { imageUrl, visible: true });

    if (!imageUrl) return;

    this.textureLoader.load(imageUrl, (texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      const img = texture.image as
        | { width?: number; height?: number }
        | undefined;
      const aspect =
        img && img.width && img.height ? img.width / img.height : 1;
      this.refAspects[slot] = aspect;

      const cfg = useEditorStore.getState().referencePlanes[slot];
      const geom = new THREE.PlaneGeometry(aspect * cfg.scale, cfg.scale);
      const mat = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: cfg.opacity,
        depthWrite: false,
        side: THREE.DoubleSide,
      });

      const mesh = new THREE.Mesh(geom, mat);
      mesh.name = `Reference_${slot}`;
      mesh.renderOrder = -1;
      this.helperGroup.add(mesh);
      this.refMeshes[slot] = mesh;
      this.syncReferencePlanes();
    });
  }

  public clearReferenceImage(slot: ReferenceSlot) {
    const existing = this.refMeshes[slot];
    if (!existing) return;
    existing.geometry.dispose();
    const mat = existing.material as THREE.MeshBasicMaterial;
    mat.map?.dispose();
    mat.dispose();
    this.helperGroup.remove(existing);
    this.refMeshes[slot] = null;
  }

  public syncReferencePlanes() {
    const { referencePlanes, cameraView } = useEditorStore.getState();

    (["front", "side"] as const).forEach((slot) => {
      const mesh = this.refMeshes[slot];
      if (!mesh) return;

      const cfg = referencePlanes[slot];
      const aspect = this.refAspects[slot];

      mesh.geometry.dispose();
      mesh.geometry = new THREE.PlaneGeometry(aspect * cfg.scale, cfg.scale);

      const mat = mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = cfg.opacity;

      const baseY = cfg.scale * 0.5 + cfg.offsetY;
      if (slot === "front") {
        mesh.position.set(cfg.offsetX, baseY, -2.5);
        mesh.rotation.set(0, 0, 0);
      } else {
        mesh.position.set(-2.5, baseY, cfg.offsetX);
        mesh.rotation.set(0, Math.PI / 2, 0);
      }

      if (!cfg.visible) {
        mesh.visible = false;
      } else if (cameraView === "FRONT") {
        mesh.visible = slot === "front";
      } else if (cameraView === "SIDE") {
        mesh.visible = slot === "side";
      } else if (cameraView === "TOP") {
        mesh.visible = false;
      } else {
        mesh.visible = true;
      }
    });
  }

  // --- Geometry & Parametric Primitive Factory ---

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
      side: THREE.DoubleSide,
    });
  }

  public createDefaultPrimitiveParams(type: PrimitiveType): PrimitiveParams {
    switch (type) {
      case "box":
        return {
          type: "box",
          width: 1,
          height: 1,
          depth: 1,
          widthSegments: 1,
          heightSegments: 1,
          depthSegments: 1,
        };
      case "cylinder":
        return {
          type: "cylinder",
          topDiameter: 1,
          bottomDiameter: 1,
          height: 1,
          radialSegments: 24,
          heightSegments: 1,
          openEnded: false,
        };
      case "cone":
        return {
          type: "cone",
          bottomDiameter: 1,
          height: 1,
          radialSegments: 24,
          heightSegments: 1,
          openEnded: false,
        };
      case "icosphere":
        return {
          type: "icosphere",
          diameter: 1,
          detail: 1,
        };
      case "plane":
        return {
          type: "plane",
          width: 1,
          depth: 1,
          widthSegments: 1,
          depthSegments: 1,
        };
    }
  }

  public buildGeometryFromParams(
    params: PrimitiveParams,
    hexColor: string,
  ): THREE.BufferGeometry {
    let rawGeom: THREE.BufferGeometry;

    switch (params.type) {
      case "box": {
        rawGeom = new THREE.BoxGeometry(
          Math.max(0.01, params.width),
          Math.max(0.01, params.height),
          Math.max(0.01, params.depth),
          Math.max(1, Math.min(32, Math.round(params.widthSegments))),
          Math.max(1, Math.min(32, Math.round(params.heightSegments))),
          Math.max(1, Math.min(32, Math.round(params.depthSegments))),
        );
        break;
      }
      case "cylinder": {
        const topR = Math.max(0, params.topDiameter * 0.5);
        const botR = Math.max(0, params.bottomDiameter * 0.5);
        rawGeom = new THREE.CylinderGeometry(
          topR,
          botR,
          Math.max(0.01, params.height),
          Math.max(3, Math.min(64, Math.round(params.radialSegments))),
          Math.max(1, Math.min(32, Math.round(params.heightSegments))),
          params.openEnded,
        );
        break;
      }
      case "cone": {
        const botR = Math.max(0.005, params.bottomDiameter * 0.5);
        rawGeom = new THREE.ConeGeometry(
          botR,
          Math.max(0.01, params.height),
          Math.max(3, Math.min(64, Math.round(params.radialSegments))),
          Math.max(1, Math.min(32, Math.round(params.heightSegments))),
          params.openEnded,
        );
        break;
      }
      case "icosphere": {
        const radius = Math.max(0.005, params.diameter * 0.5);
        const detail = Math.max(0, Math.min(4, Math.round(params.detail)));
        rawGeom = new THREE.IcosahedronGeometry(radius, detail);
        break;
      }
      case "plane": {
        rawGeom = new THREE.PlaneGeometry(
          Math.max(0.01, params.width),
          Math.max(0.01, params.depth),
          Math.max(1, Math.min(32, Math.round(params.widthSegments))),
          Math.max(1, Math.min(32, Math.round(params.depthSegments))),
        );
        rawGeom.rotateX(-Math.PI / 2);
        break;
      }
    }

    const prepared = this.prepareLowPolyGeometry(rawGeom, hexColor);
    rawGeom.dispose();
    return prepared;
  }

  public addPrimitive(
    type: PrimitiveType,
    parentId?: string | null,
  ): THREE.Mesh {
    const { activeColor } = useEditorStore.getState();
    const params = this.createDefaultPrimitiveParams(type);
    const geom = this.buildGeometryFromParams(params, activeColor);

    const mesh = new THREE.Mesh(geom, this.createMaterial());
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const id = crypto.randomUUID();
    mesh.userData.id = id;
    mesh.userData.primitiveParams = { ...params };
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

  public updateSelectedPrimitiveParams(
    patch: Record<string, unknown>,
    commitHistory = true,
  ) {
    const id = useEditorStore.getState().selectedId;
    const obj = this.getObjectById(id);
    if (!(obj instanceof THREE.Mesh) || !obj.userData.primitiveParams) return;

    const prevParams = obj.userData.primitiveParams as PrimitiveParams;
    const nextParams = { ...prevParams, ...patch } as PrimitiveParams;

    // Preserve current base vertex color if user already painted the object
    let hexColor = useEditorStore.getState().activeColor;
    const colAttr = obj.geometry.getAttribute("color");
    if (colAttr && colAttr.count > 0) {
      const c = new THREE.Color(
        colAttr.getX(0),
        colAttr.getY(0),
        colAttr.getZ(0),
      );
      hexColor = `#${c.getHexString()}`;
    }

    // Anchor bottom Y position when height changes so objects don't sink through floor
    const prevHeight = "height" in prevParams ? prevParams.height : null;
    const nextHeight = "height" in nextParams ? nextParams.height : null;
    if (
      prevHeight !== null &&
      nextHeight !== null &&
      Math.abs(nextHeight - prevHeight) > 1e-6
    ) {
      obj.position.y += (nextHeight - prevHeight) * 0.5 * obj.scale.y;
    }

    obj.geometry.dispose();
    obj.geometry = this.buildGeometryFromParams(nextParams, hexColor);
    obj.userData.primitiveParams = nextParams;

    this.syncSelectedTransform();
    if (commitHistory) {
      this.pushHistory();
    }
  }

  public snapSelectedPrimitiveTo60Deg() {
    const id = useEditorStore.getState().selectedId;
    const obj = this.getObjectById(id);
    if (!(obj instanceof THREE.Mesh) || !obj.userData.primitiveParams) return;

    const params = obj.userData.primitiveParams as PrimitiveParams;
    const sqrt3 = Math.sqrt(3); // 1 / tan(30 deg) => apex angle 60 deg

    if (params.type === "cone") {
      const radialDiff = Math.max(0.025, params.bottomDiameter * 0.5);
      const targetHeight = Math.round(radialDiff * sqrt3 * 1000) / 1000;
      this.updateSelectedPrimitiveParams({ height: targetHeight }, true);
      return;
    }

    if (params.type === "cylinder") {
      let topD = params.topDiameter;
      let botD = params.bottomDiameter;
      // If top and bottom diameters are currently identical, taper bottom to 20% first
      if (Math.abs(topD - botD) < 0.01) {
        botD = Math.max(0.05, Math.round(topD * 0.2 * 100) / 100);
      }
      const radialDiff = Math.abs(topD - botD) * 0.5;
      const targetHeight = Math.round(radialDiff * sqrt3 * 1000) / 1000;
      this.updateSelectedPrimitiveParams(
        { topDiameter: topD, bottomDiameter: botD, height: targetHeight },
        true,
      );
    }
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

  // --- Import External .GLB / .GLTF into Scene ---

  public async importGLB(file: File): Promise<boolean> {
    const buffer = await file.arrayBuffer();
    const loader = new GLTFLoader();

    return new Promise((resolve) => {
      loader.parse(
        buffer,
        "",
        (gltf) => {
          const baseName =
            file.name.replace(/\.(glb|gltf)$/i, "").trim() ||
            `Imported_${this.objectMap.size + 1}`;

          const rootGroup = new THREE.Group();
          const rootId = crypto.randomUUID();
          rootGroup.userData.id = rootId;
          rootGroup.name = baseName;

          const extractMaterialColor = (
            mat: THREE.Material | THREE.Material[],
          ): THREE.Color => {
            const first = Array.isArray(mat) ? mat[0] : mat;
            if (
              first &&
              "color" in first &&
              first.color instanceof THREE.Color
            ) {
              return first.color.clone();
            }
            return new THREE.Color("#e4e4e7");
          };

          const ingestNode = (
            src: THREE.Object3D,
            destParent: THREE.Object3D,
          ) => {
            if (src instanceof THREE.Mesh && src.geometry) {
              const rawPos = src.geometry.getAttribute("position");
              if (!rawPos || rawPos.count === 0) return;

              const geom = src.geometry.index
                ? src.geometry.toNonIndexed()
                : src.geometry.clone();
              geom.computeVertexNormals();

              const pos = geom.getAttribute("position");
              if (!geom.getAttribute("color")) {
                const matColor = extractMaterialColor(src.material);
                const colors = new Float32Array(pos.count * 3);
                for (let i = 0; i < pos.count; i++) {
                  colors[i * 3] = matColor.r;
                  colors[i * 3 + 1] = matColor.g;
                  colors[i * 3 + 2] = matColor.b;
                }
                geom.setAttribute(
                  "color",
                  new THREE.BufferAttribute(colors, 3),
                );
              }

              const mesh = new THREE.Mesh(geom, this.createMaterial());
              mesh.castShadow = true;
              mesh.receiveShadow = true;
              mesh.name = src.name || `Mesh_${this.objectMap.size + 1}`;
              mesh.visible = src.visible;
              mesh.position.copy(src.position);
              mesh.rotation.copy(src.rotation);
              mesh.scale.copy(src.scale);

              const id = crypto.randomUUID();
              mesh.userData.id = id;
              destParent.add(mesh);
              this.objectMap.set(id, mesh);
              return;
            }

            const grp = new THREE.Group();
            grp.name = src.name || `Group_${this.objectMap.size + 1}`;
            grp.visible = src.visible;
            grp.position.copy(src.position);
            grp.rotation.copy(src.rotation);
            grp.scale.copy(src.scale);

            const id = crypto.randomUUID();
            grp.userData.id = id;
            destParent.add(grp);
            this.objectMap.set(id, grp);

            for (const child of src.children) {
              ingestNode(child, grp);
            }
          };

          for (const child of gltf.scene.children) {
            ingestNode(child, rootGroup);
          }

          if (rootGroup.children.length === 0) {
            resolve(false);
            return;
          }

          this.assetRoot.add(rootGroup);
          this.objectMap.set(rootId, rootGroup);

          useEditorStore.getState().setMode("OBJECT");
          this.selectObject(rootId);
          this.syncOutliner();
          this.pushHistory();
          resolve(true);
        },
        () => resolve(false),
      );
    });
  }

  // --- Selection, Multi-Select, Duplicate, Group, Ungroup, Align & Boolean ---

  public getObjectById(id: string | null): THREE.Object3D | null {
    if (!id) return null;
    return this.objectMap.get(id) || null;
  }

  public getTopLevelSelectedObjects(): THREE.Object3D[] {
    const ids = useEditorStore.getState().selectedIds;
    const selectedSet = new Set(ids);
    const result: THREE.Object3D[] = [];

    for (const id of ids) {
      const obj = this.objectMap.get(id);
      if (!obj) continue;
      let ancestorSelected = false;
      let curr = obj.parent;
      while (curr && curr !== this.assetRoot) {
        if (curr.userData.id && selectedSet.has(curr.userData.id)) {
          ancestorSelected = true;
          break;
        }
        curr = curr.parent;
      }
      if (!ancestorSelected) {
        result.push(obj);
      }
    }
    return result;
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
    useEditorStore.getState().setSelectedId(id);
    this.syncSelectedTransform();
  }

  public selectMultiple(ids: string[]) {
    useEditorStore.getState().setSelectedIds(ids);
    this.syncSelectedTransform();
  }

  public toggleSelectObject(id: string) {
    useEditorStore.getState().toggleSelectedId(id);
    this.syncSelectedTransform();
  }

  public duplicateSelected() {
    const targets = this.getTopLevelSelectedObjects();
    if (targets.length === 0) return;

    const { snapEnabled, snapSize } = useEditorStore.getState();
    const offset = snapEnabled ? snapSize : 0.25;
    const newIds: string[] = [];

    const cloneRecursive = (
      src: THREE.Object3D,
      parent: THREE.Object3D,
      isRoot: boolean,
    ): THREE.Object3D => {
      let copy: THREE.Object3D;
      if (src instanceof THREE.Mesh) {
        const clonedGeom = src.geometry.clone();
        const mesh = new THREE.Mesh(clonedGeom, this.createMaterial());
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        if (src.userData.primitiveParams) {
          mesh.userData.primitiveParams = { ...src.userData.primitiveParams };
        }
        copy = mesh;
      } else {
        copy = new THREE.Group();
      }

      const newId = crypto.randomUUID();
      copy.userData.id = newId;
      copy.name = isRoot ? `${src.name}_copy` : src.name;
      copy.visible = src.visible;
      copy.position.copy(src.position);
      if (isRoot) {
        copy.position.x += offset;
      }
      copy.rotation.copy(src.rotation);
      copy.scale.copy(src.scale);

      parent.add(copy);
      this.objectMap.set(newId, copy);

      for (const child of src.children) {
        if (child.userData.id) {
          cloneRecursive(child, copy, false);
        }
      }
      return copy;
    };

    for (const target of targets) {
      const parent = target.parent || this.assetRoot;
      const cloned = cloneRecursive(target, parent, true);
      newIds.push(cloned.userData.id);
    }

    this.selectMultiple(newIds);
    this.syncOutliner();
    this.pushHistory();
  }

  public groupSelected() {
    const targets = this.getTopLevelSelectedObjects();
    if (targets.length === 0) return;

    const commonParent = targets[0].parent || this.assetRoot;
    const centroid = new THREE.Vector3();
    const wp = new THREE.Vector3();

    for (const t of targets) {
      t.updateWorldMatrix(true, false);
      t.getWorldPosition(wp);
      centroid.add(wp);
    }
    centroid.divideScalar(targets.length);

    const group = new THREE.Group();
    const id = crypto.randomUUID();
    group.userData.id = id;
    group.name = `Group_${this.objectMap.size + 1}`;

    commonParent.add(group);
    group.position.copy(commonParent.worldToLocal(centroid));
    group.updateWorldMatrix(true, false);
    this.objectMap.set(id, group);

    for (const t of targets) {
      group.attach(t);
    }

    this.selectObject(id);
    this.syncOutliner();
    this.pushHistory();
  }

  public ungroupSelected() {
    const targets = this.getTopLevelSelectedObjects();
    const groups = targets.filter(
      (obj): obj is THREE.Group => obj instanceof THREE.Group,
    );
    if (groups.length === 0) return;

    const releasedIds: string[] = [];

    for (const group of groups) {
      const parent = group.parent || this.assetRoot;
      const children = [...group.children].filter((c) =>
        Boolean(c.userData.id),
      );

      for (const child of children) {
        parent.attach(child);
        releasedIds.push(child.userData.id);
      }

      if (this.transformControls.object === group) {
        this.transformControls.detach();
      }
      if (group.userData.id) {
        this.objectMap.delete(group.userData.id);
      }
      parent.remove(group);
    }

    this.selectMultiple(releasedIds);
    this.syncOutliner();
    this.pushHistory();
  }

  public alignSelected(axis: "x" | "y" | "z", edge: "MIN" | "CENTER" | "MAX") {
    const targets = this.getTopLevelSelectedObjects();
    if (targets.length < 2) return;

    const itemBoxes = targets.map((obj) => {
      obj.updateWorldMatrix(true, true);
      const box = new THREE.Box3().setFromObject(obj);
      return { obj, box };
    });

    const totalBox = new THREE.Box3();
    for (const item of itemBoxes) {
      totalBox.union(item.box);
    }

    const targetCoord =
      edge === "MIN"
        ? totalBox.min[axis]
        : edge === "MAX"
          ? totalBox.max[axis]
          : (totalBox.min[axis] + totalBox.max[axis]) * 0.5;

    for (const { obj, box } of itemBoxes) {
      const currentCoord =
        edge === "MIN"
          ? box.min[axis]
          : edge === "MAX"
            ? box.max[axis]
            : (box.min[axis] + box.max[axis]) * 0.5;

      const worldDelta = targetCoord - currentCoord;
      if (Math.abs(worldDelta) < 1e-6) continue;

      const worldPos = new THREE.Vector3();
      obj.getWorldPosition(worldPos);
      worldPos[axis] += worldDelta;

      if (obj.parent) {
        obj.position.copy(obj.parent.worldToLocal(worldPos));
      } else {
        obj.position.copy(worldPos);
      }
    }

    this.syncSelectedTransform();
    this.pushHistory();
  }

  public applyBooleanOnSelected(op: BooleanOperation): boolean {
    const ids = useEditorStore.getState().selectedIds;
    if (ids.length !== 2) return false;

    const objA = this.getObjectById(ids[0]);
    const objB = this.getObjectById(ids[1]);
    if (!(objA instanceof THREE.Mesh) || !(objB instanceof THREE.Mesh))
      return false;

    const resultGeom = GeometryEditor.booleanOperation(objA, objB, op);
    if (!resultGeom) return false;

    const parent = objA.parent || this.assetRoot;
    parent.updateWorldMatrix(true, false);

    const invParent = parent.matrixWorld.clone().invert();
    resultGeom.applyMatrix4(invParent);
    resultGeom.computeBoundingBox();

    const center = new THREE.Vector3();
    resultGeom.boundingBox?.getCenter(center);
    resultGeom.translate(-center.x, -center.y, -center.z);

    const newMesh = new THREE.Mesh(resultGeom, this.createMaterial());
    newMesh.castShadow = true;
    newMesh.receiveShadow = true;
    newMesh.position.copy(center);

    const newId = crypto.randomUUID();
    newMesh.userData.id = newId;
    newMesh.name = `${objA.name}_${op.toLowerCase()}`;

    parent.add(newMesh);
    this.objectMap.set(newId, newMesh);

    this.removeNodeInternal(objA.userData.id);
    this.removeNodeInternal(objB.userData.id);

    this.selectObject(newId);
    this.syncOutliner();
    this.pushHistory();
    return true;
  }

  public setTransformGizmoMode(mode: TransformMode) {
    this.transformControls.setMode(mode);
  }

  public applySnapSettings() {
    const { mode, snapEnabled, snapSize } = useEditorStore.getState();
    if (!snapEnabled) {
      this.transformControls.setTranslationSnap(null);
      this.transformControls.setRotationSnap(null);
      this.transformControls.setScaleSnap(null);
      return;
    }

    if (mode === "EDIT") {
      const fineSnap = Math.min(snapSize, 0.01);
      this.transformControls.setTranslationSnap(fineSnap);
      this.transformControls.setRotationSnap(THREE.MathUtils.degToRad(5));
      this.transformControls.setScaleSnap(fineSnap);
    } else {
      this.transformControls.setTranslationSnap(snapSize);
      this.transformControls.setRotationSnap(THREE.MathUtils.degToRad(15));
      this.transformControls.setScaleSnap(snapSize);
    }
  }

  public updateSelectedTransform(
    axis: "position" | "rotation" | "scale",
    values: [number, number, number],
    commitHistory = true,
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
    if (commitHistory) {
      this.pushHistory();
    }
  }

  public updateSelectedDimensions(
    targetDims: [number, number, number],
    commitHistory = true,
  ) {
    const id = useEditorStore.getState().selectedId;
    const obj = this.getObjectById(id);
    if (!obj) return;

    obj.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(obj);
    if (box.isEmpty()) return;

    const currentSize = new THREE.Vector3();
    box.getSize(currentSize);

    const currArr: [number, number, number] = [
      currentSize.x,
      currentSize.y,
      currentSize.z,
    ];
    const scaleArr: [number, number, number] = [
      obj.scale.x,
      obj.scale.y,
      obj.scale.z,
    ];

    for (let i = 0; i < 3; i++) {
      if (currArr[i] > 1e-5) {
        const nextVal = Math.max(0.005, targetDims[i]);
        const ratio = nextVal / currArr[i];
        scaleArr[i] = Math.max(0.005, scaleArr[i] * ratio);
      }
    }

    obj.scale.set(...scaleArr);
    this.syncSelectedTransform();
    if (commitHistory) {
      this.pushHistory();
    }
  }

  public syncSelectedTransform() {
    const id = useEditorStore.getState().selectedId;
    const obj = this.getObjectById(id);
    if (!obj) {
      useEditorStore.getState().setSelectedTransform(null);
      useEditorStore.getState().setSelectedDimensions(null);
      useEditorStore.getState().setSelectedPrimitiveParams(null);
      return;
    }

    obj.updateWorldMatrix(true, true);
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

    const box = new THREE.Box3().setFromObject(obj);
    if (box.isEmpty()) {
      useEditorStore.getState().setSelectedDimensions(null);
    } else {
      const size = new THREE.Vector3();
      box.getSize(size);
      useEditorStore
        .getState()
        .setSelectedDimensions([round(size.x), round(size.y), round(size.z)]);
    }

    const params = obj.userData?.primitiveParams as PrimitiveParams | undefined;
    useEditorStore
      .getState()
      .setSelectedPrimitiveParams(params ? { ...params } : null);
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

    let check: THREE.Object3D | null = targetParent;
    while (check) {
      if (check === node) return;
      check = check.parent;
    }

    targetParent.attach(node);
    this.syncOutliner();
    this.syncSelectedTransform();
    this.pushHistory();
  }

  private removeNodeInternal(id: string) {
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
  }

  public deleteNode(id: string) {
    this.removeNodeInternal(id);
    const remaining = useEditorStore
      .getState()
      .selectedIds.filter((item) => item !== id);
    this.selectMultiple(remaining);
    this.syncOutliner();
    this.pushHistory();
  }

  public deleteSelected() {
    const targets = this.getTopLevelSelectedObjects();
    if (targets.length === 0) return;

    for (const t of targets) {
      if (t.userData.id) {
        this.removeNodeInternal(t.userData.id);
      }
    }
    this.selectObject(null);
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

  // --- Project Serialization, New Scene & Undo/Redo Stack ---

  public getSerializedScene(): SerializedNode[] {
    return this.serializeTree(this.assetRoot);
  }

  public loadSerializedScene(nodes: SerializedNode[], resetHistory = true) {
    this.transformControls.detach();
    while (this.assetRoot.children.length > 0) {
      const child = this.assetRoot.children[0];
      child.traverse((c) => {
        if (c instanceof THREE.Mesh) c.geometry.dispose();
      });
      this.assetRoot.remove(child);
    }
    this.objectMap.clear();

    this.restoreTree(nodes, this.assetRoot);
    this.syncOutliner();

    if (resetHistory) {
      useEditorStore.getState().setMode("OBJECT");
      this.selectObject(null);
      this.undoStack = [];
      this.redoStack = [];
      this.pushHistory();
    } else {
      const validIds = useEditorStore
        .getState()
        .selectedIds.filter((id) => this.objectMap.has(id));
      this.selectMultiple(validIds);
      this.updateHistoryFlags();
    }
  }

  public newScene() {
    this.loadSerializedScene([], true);
    useEditorStore
      .getState()
      .setProjectInfo(crypto.randomUUID(), "Untitled_Asset", null);
    this.addPrimitive("box");
    this.undoStack = [];
    this.redoStack = [];
    this.pushHistory();
  }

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
        if (child.userData.primitiveParams) {
          entry.primitiveParams = { ...child.userData.primitiveParams };
        }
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
        if (item.primitiveParams) {
          mesh.userData.primitiveParams = { ...item.primitiveParams };
        }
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
    const parsed: SerializedNode[] = JSON.parse(json);
    this.loadSerializedScene(parsed, false);
  }

  private updateHistoryFlags() {
    useEditorStore
      .getState()
      .setHistoryFlags(this.undoStack.length > 1, this.redoStack.length > 0);
  }
}
