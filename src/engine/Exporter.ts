import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import * as BufferGeometryUtils from "three/examples/jsm/utils/BufferGeometryUtils.js";

export interface CodeExportOptions {
  mergeStatic: boolean;
  typescript: boolean;
}

export class Exporter {
  /**
   * Exports the asset hierarchy as a binary .glb file, preserving THREE.Group
   * structures, node names (for NPC limb animation), and vertex colors.
   */
  public static exportGLB(
    assetRoot: THREE.Group,
    filename = "polyforge_asset.glb",
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const exporter = new GLTFExporter();
      exporter.parse(
        assetRoot,
        (result) => {
          if (result instanceof ArrayBuffer) {
            const blob = new Blob([result], { type: "model/gltf-binary" });
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = filename.endsWith(".glb")
              ? filename
              : `${filename}.glb`;
            link.click();
            URL.revokeObjectURL(url);
            resolve();
          } else {
            reject(new Error("Expected binary ArrayBuffer from GLTFExporter"));
          }
        },
        (error) => reject(error),
        { binary: true },
      );
    });
  }

  /**
   * Generates standalone, dependency-free Three.js code reconstructing the asset.
   * - mergeStatic = true: merges all visible meshes into 1 BufferGeometry (1 draw call).
   * - mergeStatic = false: preserves full THREE.Group hierarchy for procedural animation.
   */
  public static generateThreeJSCode(
    assetRoot: THREE.Group,
    options: CodeExportOptions,
  ): string {
    const { mergeStatic, typescript } = options;
    const fmt = (arr: ArrayLike<number>) =>
      Array.from(arr)
        .map((n) => Number(n.toFixed(4)))
        .join(", ");

    if (mergeStatic) {
      assetRoot.updateWorldMatrix(true, true);
      const geoms: THREE.BufferGeometry[] = [];

      assetRoot.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.visible) {
          const cloned = obj.geometry.clone();
          cloned.applyMatrix4(obj.matrixWorld);
          cloned.computeVertexNormals();
          geoms.push(cloned);
        }
      });

      if (geoms.length === 0) {
        return "// Scene is empty. Add shapes before exporting code.";
      }

      const merged = BufferGeometryUtils.mergeGeometries(geoms, false);
      geoms.forEach((g) => g.dispose());

      if (!merged) {
        return "// Failed to merge geometries.";
      }

      const pos = merged.getAttribute("position").array;
      const norm = merged.getAttribute("normal").array;
      const col = merged.getAttribute("color")?.array;

      const sig = typescript
        ? "export function createMergedAsset(): THREE.Mesh {"
        : "export function createMergedAsset() {";

      const code = `import * as THREE from 'three';

${sig}
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([${fmt(pos)}], 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([${fmt(norm)}], 3));
  ${col ? `geometry.setAttribute('color', new THREE.Float32BufferAttribute([${fmt(col)}], 3));` : ""}

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.08,
    flatShading: true,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}`;

      merged.dispose();
      return code;
    }

    // Hierarchical mode: preserves THREE.Group tree & object names
    let counter = 0;
    const lines: string[] = [
      `import * as THREE from 'three';`,
      ``,
      typescript
        ? `export function createAsset(): THREE.Group {`
        : `export function createAsset() {`,
      `  const root = new THREE.Group();`,
      `  root.name = 'AssetRoot';`,
      ``,
      `  const sharedMaterial = new THREE.MeshStandardMaterial({`,
      `    vertexColors: true,`,
      `    roughness: 0.78,`,
      `    metalness: 0.08,`,
      `    flatShading: true,`,
      `  });`,
      ``,
    ];

    const emitNode = (obj: THREE.Object3D, parentVar: string) => {
      for (const child of obj.children) {
        if (!child.visible) continue;
        counter++;
        const safeName = child.name.replace(/"/g, '\\"');

        if (child instanceof THREE.Group) {
          const varName = `group_${counter}`;
          lines.push(`  const ${varName} = new THREE.Group();`);
          lines.push(`  ${varName}.name = "${safeName}";`);
          lines.push(
            `  ${varName}.position.set(${fmt([child.position.x, child.position.y, child.position.z])});`,
          );
          lines.push(
            `  ${varName}.rotation.set(${fmt([child.rotation.x, child.rotation.y, child.rotation.z])});`,
          );
          lines.push(
            `  ${varName}.scale.set(${fmt([child.scale.x, child.scale.y, child.scale.z])});`,
          );
          lines.push(`  ${parentVar}.add(${varName});`);
          lines.push(``);
          emitNode(child, varName);
        } else if (child instanceof THREE.Mesh) {
          const varName = `mesh_${counter}`;
          const geomVar = `geom_${counter}`;
          const pos = child.geometry.getAttribute("position").array;
          const norm = child.geometry.getAttribute("normal")?.array;
          const col = child.geometry.getAttribute("color")?.array;

          lines.push(`  const ${geomVar} = new THREE.BufferGeometry();`);
          lines.push(
            `  ${geomVar}.setAttribute('position', new THREE.Float32BufferAttribute([${fmt(pos)}], 3));`,
          );
          if (norm) {
            lines.push(
              `  ${geomVar}.setAttribute('normal', new THREE.Float32BufferAttribute([${fmt(norm)}], 3));`,
            );
          }
          if (col) {
            lines.push(
              `  ${geomVar}.setAttribute('color', new THREE.Float32BufferAttribute([${fmt(col)}], 3));`,
            );
          }
          lines.push(
            `  const ${varName} = new THREE.Mesh(${geomVar}, sharedMaterial);`,
          );
          lines.push(`  ${varName}.name = "${safeName}";`);
          lines.push(
            `  ${varName}.position.set(${fmt([child.position.x, child.position.y, child.position.z])});`,
          );
          lines.push(
            `  ${varName}.rotation.set(${fmt([child.rotation.x, child.rotation.y, child.rotation.z])});`,
          );
          lines.push(
            `  ${varName}.scale.set(${fmt([child.scale.x, child.scale.y, child.scale.z])});`,
          );
          lines.push(`  ${varName}.castShadow = true;`);
          lines.push(`  ${varName}.receiveShadow = true;`);
          lines.push(`  ${parentVar}.add(${varName});`);
          lines.push(``);
        }
      }
    };

    emitNode(assetRoot, "root");
    lines.push(`  return root;`);
    lines.push(`}`);

    return lines.join("\n");
  }
}
