import * as THREE from "three";
import { GeometryEditor } from "./GeometryEditor";

const EPSILON = 1e-3;

export class ColorManager {
  /**
   * Paints every vertex of a mesh with a single solid hex color.
   */
  public static paintWholeMesh(mesh: THREE.Mesh, hexColor: string) {
    const geom = mesh.geometry;
    const pos = geom.getAttribute("position");
    let col = geom.getAttribute("color");

    if (!col) {
      col = new THREE.Float32BufferAttribute(
        new Float32Array(pos.count * 3),
        3,
      );
      geom.setAttribute("color", col);
    }

    const color = new THREE.Color(hexColor);
    for (let i = 0; i < pos.count; i++) {
      col.setXYZ(i, color.r, color.g, color.b);
    }
    col.needsUpdate = true;
  }

  /**
   * Paints a clicked face (automatically detecting a coplanar quad if present).
   * When mirrorX is active, also paints the symmetric face on the -X side.
   */
  public static paintFace(
    mesh: THREE.Mesh,
    triIndex: number,
    hexColor: string,
    mirrorX = false,
  ) {
    const geom = mesh.geometry;
    const pos = geom.getAttribute("position");
    let col = geom.getAttribute("color");

    if (!col) {
      col = new THREE.Float32BufferAttribute(
        new Float32Array(pos.count * 3).fill(1),
        3,
      );
      geom.setAttribute("color", col);
    }

    const color = new THREE.Color(hexColor);
    const targetTris = new Set<number>(
      GeometryEditor.getConnectedQuadTriangles(geom, triIndex),
    );

    if (mirrorX) {
      const triCount = Math.floor(pos.count / 3);
      for (const t of Array.from(targetTris)) {
        const cx =
          (pos.getX(t * 3) + pos.getX(t * 3 + 1) + pos.getX(t * 3 + 2)) / 3;
        const cy =
          (pos.getY(t * 3) + pos.getY(t * 3 + 1) + pos.getY(t * 3 + 2)) / 3;
        const cz =
          (pos.getZ(t * 3) + pos.getZ(t * 3 + 1) + pos.getZ(t * 3 + 2)) / 3;
        if (Math.abs(cx) < EPSILON) continue;

        for (let cand = 0; cand < triCount; cand++) {
          const ccx =
            (pos.getX(cand * 3) +
              pos.getX(cand * 3 + 1) +
              pos.getX(cand * 3 + 2)) /
            3;
          const ccy =
            (pos.getY(cand * 3) +
              pos.getY(cand * 3 + 1) +
              pos.getY(cand * 3 + 2)) /
            3;
          const ccz =
            (pos.getZ(cand * 3) +
              pos.getZ(cand * 3 + 1) +
              pos.getZ(cand * 3 + 2)) /
            3;

          if (
            Math.abs(ccx - -cx) < EPSILON &&
            Math.abs(ccy - cy) < EPSILON &&
            Math.abs(ccz - cz) < EPSILON
          ) {
            targetTris.add(cand);
          }
        }
      }
    }

    for (const t of targetTris) {
      for (let k = 0; k < 3; k++) {
        col.setXYZ(t * 3 + k, color.r, color.g, color.b);
      }
    }
    col.needsUpdate = true;
  }
}
