import * as THREE from "three";
import {
  Brush,
  Evaluator,
  ADDITION,
  SUBTRACTION,
  INTERSECTION,
} from "three-bvh-csg";
import type { BooleanOperation } from "../types/editor";

const EPSILON = 1e-4;

function posKey(x: number, y: number, z: number): string {
  return `${Math.round(x / EPSILON)}_${Math.round(y / EPSILON)}_${Math.round(z / EPSILON)}`;
}

export class GeometryEditor {
  /**
   * Finds all vertex indices in non-indexed BufferGeometry sharing the same (x, y, z)
   * so flat-shaded cubes never tear apart when pulled.
   */
  public static getWeldedIndices(
    geom: THREE.BufferGeometry,
    target: THREE.Vector3,
  ): number[] {
    const pos = geom.getAttribute("position");
    const indices: number[] = [];
    for (let i = 0; i < pos.count; i++) {
      if (
        Math.abs(pos.getX(i) - target.x) < EPSILON &&
        Math.abs(pos.getY(i) - target.y) < EPSILON &&
        Math.abs(pos.getZ(i) - target.z) < EPSILON
      ) {
        indices.push(i);
      }
    }
    return indices;
  }

  /**
   * Returns unique vertex positions in local space (for rendering vertex handles).
   */
  public static getUniqueVertices(geom: THREE.BufferGeometry): THREE.Vector3[] {
    const pos = geom.getAttribute("position");
    const seen = new Set<string>();
    const unique: THREE.Vector3[] = [];

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const key = posKey(x, y, z);
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(new THREE.Vector3(x, y, z));
      }
    }
    return unique;
  }

  /**
   * Translates a set of local-space target points (welded) by localDelta,
   * optionally mirroring across the X axis (-x, y, z) -> (-dx, dy, dz).
   */
  public static translateWeldedPoints(
    geom: THREE.BufferGeometry,
    targets: THREE.Vector3[],
    localDelta: THREE.Vector3,
    mirrorX: boolean,
  ) {
    const pos = geom.getAttribute("position");
    const primarySet = new Set<number>();
    const mirrorSet = new Set<number>();

    for (const pt of targets) {
      for (const idx of this.getWeldedIndices(geom, pt)) {
        primarySet.add(idx);
      }
    }

    if (mirrorX) {
      for (const pt of targets) {
        // Skip mirror lookup if the vertex sits directly on the X=0 symmetry plane
        if (Math.abs(pt.x) < EPSILON) continue;
        const mirroredPt = new THREE.Vector3(-pt.x, pt.y, pt.z);
        for (const idx of this.getWeldedIndices(geom, mirroredPt)) {
          if (!primarySet.has(idx)) {
            mirrorSet.add(idx);
          }
        }
      }
    }

    for (const idx of primarySet) {
      pos.setXYZ(
        idx,
        pos.getX(idx) + localDelta.x,
        pos.getY(idx) + localDelta.y,
        pos.getZ(idx) + localDelta.z,
      );
    }

    for (const idx of mirrorSet) {
      pos.setXYZ(
        idx,
        pos.getX(idx) - localDelta.x,
        pos.getY(idx) + localDelta.y,
        pos.getZ(idx) + localDelta.z,
      );
    }

    pos.needsUpdate = true;
    geom.computeVertexNormals();
    geom.computeBoundingSphere();
    geom.computeBoundingBox();
  }

  /**
   * Given a clicked triangle index, finds any adjacent coplanar triangle sharing an edge
   * so square/quad faces can be selected, dragged, extruded, or painted as one unit.
   */
  public static getConnectedQuadTriangles(
    geom: THREE.BufferGeometry,
    triIndex: number,
  ): number[] {
    const pos = geom.getAttribute("position");
    const triCount = Math.floor(pos.count / 3);
    if (triIndex < 0 || triIndex >= triCount) return [];

    const getTriVerts = (t: number) => [
      new THREE.Vector3().fromBufferAttribute(pos, t * 3),
      new THREE.Vector3().fromBufferAttribute(pos, t * 3 + 1),
      new THREE.Vector3().fromBufferAttribute(pos, t * 3 + 2),
    ];

    const getTriNormal = (verts: THREE.Vector3[]) => {
      const e1 = new THREE.Vector3().subVectors(verts[1], verts[0]);
      const e2 = new THREE.Vector3().subVectors(verts[2], verts[0]);
      return new THREE.Vector3().crossVectors(e1, e2).normalize();
    };

    const baseVerts = getTriVerts(triIndex);
    const baseNormal = getTriNormal(baseVerts);
    const baseKeys = baseVerts.map((v) => posKey(v.x, v.y, v.z));

    for (let t = 0; t < triCount; t++) {
      if (t === triIndex) continue;
      const candVerts = getTriVerts(t);
      const candKeys = candVerts.map((v) => posKey(v.x, v.y, v.z));

      let sharedCount = 0;
      for (const k of candKeys) {
        if (baseKeys.includes(k)) sharedCount++;
      }

      if (sharedCount === 2) {
        const candNormal = getTriNormal(candVerts);
        if (baseNormal.dot(candNormal) > 0.999) {
          return [triIndex, t];
        }
      }
    }

    return [triIndex];
  }

  /**
   * Extrudes selected triangle indices outward along their average face normal,
   * generating side quad walls with matching vertex colors.
   */
  public static extrudeFaces(
    mesh: THREE.Mesh,
    triIndices: number[],
    distance = 0.25,
    mirrorX = false,
  ): number[] {
    const geom = mesh.geometry;
    const pos = geom.getAttribute("position");
    const col = geom.getAttribute("color");
    const triCount = Math.floor(pos.count / 3);

    const selectedTris = new Set<number>(
      triIndices.filter((t) => t >= 0 && t < triCount),
    );
    if (selectedTris.size === 0) return [];

    // Include mirrored faces on -X if Mirror X is active
    if (mirrorX) {
      const initialList = Array.from(selectedTris);
      for (const t of initialList) {
        const c = new THREE.Vector3();
        for (let k = 0; k < 3; k++) {
          c.x += pos.getX(t * 3 + k);
          c.y += pos.getY(t * 3 + k);
          c.z += pos.getZ(t * 3 + k);
        }
        c.divideScalar(3);
        if (Math.abs(c.x) < EPSILON) continue;

        const targetCenter = new THREE.Vector3(-c.x, c.y, c.z);
        for (let cand = 0; cand < triCount; cand++) {
          if (selectedTris.has(cand)) continue;
          const cc = new THREE.Vector3();
          for (let k = 0; k < 3; k++) {
            cc.x += pos.getX(cand * 3 + k);
            cc.y += pos.getY(cand * 3 + k);
            cc.z += pos.getZ(cand * 3 + k);
          }
          cc.divideScalar(3);
          if (cc.distanceTo(targetCenter) < EPSILON * 10) {
            selectedTris.add(cand);
          }
        }
      }
    }

    // Group selected triangles into connected coplanar patches so quad faces extrude cleanly
    const visited = new Set<number>();
    const patches: number[][] = [];

    const getNormal = (t: number) => {
      const a = new THREE.Vector3().fromBufferAttribute(pos, t * 3);
      const b = new THREE.Vector3().fromBufferAttribute(pos, t * 3 + 1);
      const c = new THREE.Vector3().fromBufferAttribute(pos, t * 3 + 2);
      return new THREE.Vector3()
        .crossVectors(b.clone().sub(a), c.clone().sub(a))
        .normalize();
    };

    for (const startTri of selectedTris) {
      if (visited.has(startTri)) continue;
      const patch: number[] = [];
      const queue = [startTri];
      const refNormal = getNormal(startTri);
      visited.add(startTri);

      while (queue.length > 0) {
        const curr = queue.shift()!;
        patch.push(curr);

        const currKeys = [0, 1, 2].map((k) =>
          posKey(
            pos.getX(curr * 3 + k),
            pos.getY(curr * 3 + k),
            pos.getZ(curr * 3 + k),
          ),
        );

        for (const cand of selectedTris) {
          if (visited.has(cand)) continue;
          const candKeys = [0, 1, 2].map((k) =>
            posKey(
              pos.getX(cand * 3 + k),
              pos.getY(cand * 3 + k),
              pos.getZ(cand * 3 + k),
            ),
          );
          const shared = candKeys.filter((k) => currKeys.includes(k)).length;
          if (shared >= 2 && getNormal(cand).dot(refNormal) > 0.995) {
            visited.add(cand);
            queue.push(cand);
          }
        }
      }
      patches.push(patch);
    }

    const newPositions: number[] = Array.from(pos.array);
    const newColors: number[] = col
      ? Array.from(col.array)
      : new Array(newPositions.length).fill(0.9);

    const pushVertex = (v: THREE.Vector3, r: number, g: number, b: number) => {
      newPositions.push(v.x, v.y, v.z);
      newColors.push(r, g, b);
    };

    for (const patch of patches) {
      const avgNormal = new THREE.Vector3();
      for (const t of patch) {
        avgNormal.add(getNormal(t));
      }
      avgNormal.normalize();
      const offset = avgNormal.clone().multiplyScalar(distance);

      // Collect directed boundary edges of this patch
      interface DirectedEdge {
        v0: THREE.Vector3;
        v1: THREE.Vector3;
        c0: [number, number, number];
        c1: [number, number, number];
        key: string;
        revKey: string;
      }

      const edges: DirectedEdge[] = [];
      const edgeKeySet = new Set<string>();

      for (const t of patch) {
        for (let e = 0; e < 3; e++) {
          const i0 = t * 3 + e;
          const i1 = t * 3 + ((e + 1) % 3);
          const v0 = new THREE.Vector3().fromBufferAttribute(pos, i0);
          const v1 = new THREE.Vector3().fromBufferAttribute(pos, i1);
          const k0 = posKey(v0.x, v0.y, v0.z);
          const k1 = posKey(v1.x, v1.y, v1.z);
          const key = `${k0}->${k1}`;
          const revKey = `${k1}->${k0}`;
          edgeKeySet.add(key);
          edges.push({
            v0,
            v1,
            c0: col
              ? [col.getX(i0), col.getY(i0), col.getZ(i0)]
              : [0.9, 0.9, 0.9],
            c1: col
              ? [col.getX(i1), col.getY(i1), col.getZ(i1)]
              : [0.9, 0.9, 0.9],
            key,
            revKey,
          });
        }
      }

      // Build side walls for exterior boundary edges only
      for (const edge of edges) {
        if (edgeKeySet.has(edge.revKey)) continue; // Internal shared edge inside quad/patch
        const top0 = edge.v0.clone().add(offset);
        const top1 = edge.v1.clone().add(offset);

        // Triangle 1: v0 -> v1 -> top1
        pushVertex(edge.v0, ...edge.c0);
        pushVertex(edge.v1, ...edge.c1);
        pushVertex(top1, ...edge.c1);

        // Triangle 2: v0 -> top1 -> top0
        pushVertex(edge.v0, ...edge.c0);
        pushVertex(top1, ...edge.c1);
        pushVertex(top0, ...edge.c0);
      }

      // Shift the original cap triangles outward
      for (const t of patch) {
        for (let k = 0; k < 3; k++) {
          const idx = (t * 3 + k) * 3;
          newPositions[idx] += offset.x;
          newPositions[idx + 1] += offset.y;
          newPositions[idx + 2] += offset.z;
        }
      }
    }

    const updatedGeom = new THREE.BufferGeometry();
    updatedGeom.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(newPositions, 3),
    );
    updatedGeom.setAttribute(
      "color",
      new THREE.Float32BufferAttribute(newColors, 3),
    );
    updatedGeom.computeVertexNormals();

    mesh.geometry.dispose();
    mesh.geometry = updatedGeom;

    return Array.from(selectedTris);
  }

  /**
   * Watertight 1-to-4 midpoint subdivision on every triangle of the mesh.
   */
  public static subdivideMesh(mesh: THREE.Mesh) {
    const geom = mesh.geometry;
    const pos = geom.getAttribute("position");
    const col = geom.getAttribute("color");
    const triCount = Math.floor(pos.count / 3);

    const outPos: number[] = [];
    const outCol: number[] = [];

    const emit = (v: THREE.Vector3, c: THREE.Color) => {
      outPos.push(v.x, v.y, v.z);
      outCol.push(c.r, c.g, c.b);
    };

    for (let t = 0; t < triCount; t++) {
      const i0 = t * 3;
      const i1 = t * 3 + 1;
      const i2 = t * 3 + 2;

      const a = new THREE.Vector3().fromBufferAttribute(pos, i0);
      const b = new THREE.Vector3().fromBufferAttribute(pos, i1);
      const c = new THREE.Vector3().fromBufferAttribute(pos, i2);

      const ca = col
        ? new THREE.Color().fromBufferAttribute(col, i0)
        : new THREE.Color("#e4e4e7");
      const cb = col
        ? new THREE.Color().fromBufferAttribute(col, i1)
        : new THREE.Color("#e4e4e7");
      const cc = col
        ? new THREE.Color().fromBufferAttribute(col, i2)
        : new THREE.Color("#e4e4e7");

      const ab = a.clone().add(b).multiplyScalar(0.5);
      const bc = b.clone().add(c).multiplyScalar(0.5);
      const caMid = c.clone().add(a).multiplyScalar(0.5);

      const cab = ca.clone().lerp(cb, 0.5);
      const cbc = cb.clone().lerp(cc, 0.5);
      const cca = cc.clone().lerp(ca, 0.5);

      // 4 sub-triangles
      emit(a, ca);
      emit(ab, cab);
      emit(caMid, cca);
      emit(ab, cab);
      emit(b, cb);
      emit(bc, cbc);
      emit(caMid, cca);
      emit(bc, cbc);
      emit(c, cc);
      emit(ab, cab);
      emit(bc, cbc);
      emit(caMid, cca);
    }

    const newGeom = new THREE.BufferGeometry();
    newGeom.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(outPos, 3),
    );
    newGeom.setAttribute("color", new THREE.Float32BufferAttribute(outCol, 3));
    newGeom.computeVertexNormals();

    mesh.geometry.dispose();
    mesh.geometry = newGeom;
  }

  /**
   * Moves an object or group's pivot/origin to newWorldPivot without changing
   * the visual world-space position of its geometry or children.
   */
  public static shiftPivot(obj: THREE.Object3D, newWorldPivot: THREE.Vector3) {
    obj.updateWorldMatrix(true, false);
    const parent = obj.parent;

    const oldLocalPos = obj.position.clone();
    const newLocalPos = parent
      ? parent.worldToLocal(newWorldPivot.clone())
      : newWorldPivot.clone();

    const localDelta = newLocalPos.clone().sub(oldLocalPos);
    if (localDelta.lengthSq() < 1e-8) return;

    // Convert delta from parent space into obj's own internal local space
    const invQuat = obj.quaternion.clone().invert();
    const internalOffset = localDelta.clone().applyQuaternion(invQuat);
    internalOffset.set(
      internalOffset.x / (obj.scale.x || 1),
      internalOffset.y / (obj.scale.y || 1),
      internalOffset.z / (obj.scale.z || 1),
    );

    obj.position.copy(newLocalPos);

    if (obj instanceof THREE.Mesh) {
      obj.geometry.translate(
        -internalOffset.x,
        -internalOffset.y,
        -internalOffset.z,
      );
      obj.geometry.computeBoundingSphere();
      obj.geometry.computeBoundingBox();
    } else if (obj instanceof THREE.Group) {
      for (const child of obj.children) {
        child.position.sub(internalOffset);
      }
    }
  }

  /**
   * Performs 3D CSG Boolean (SUBTRACT, UNION, INTERSECT) on two meshes in world space,
   * returning a clean non-indexed BufferGeometry preserving vertexColors.
   */
  public static booleanOperation(
    meshA: THREE.Mesh,
    meshB: THREE.Mesh,
    op: BooleanOperation,
  ): THREE.BufferGeometry | null {
    meshA.updateWorldMatrix(true, false);
    meshB.updateWorldMatrix(true, false);

    const prepareForCSG = (mesh: THREE.Mesh): THREE.BufferGeometry => {
      const g = mesh.geometry.clone();
      g.applyMatrix4(mesh.matrixWorld);
      if (!g.getAttribute("normal")) {
        g.computeVertexNormals();
      }
      const pos = g.getAttribute("position");
      if (!g.getAttribute("color")) {
        const colors = new Float32Array(pos.count * 3).fill(0.9);
        g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      }
      // Remove UV if present so both brushes share identical attribute schemas
      if (g.getAttribute("uv")) {
        g.deleteAttribute("uv");
      }
      return g;
    };

    const geomA = prepareForCSG(meshA);
    const geomB = prepareForCSG(meshB);

    const brushA = new Brush(geomA);
    const brushB = new Brush(geomB);
    brushA.updateMatrixWorld();
    brushB.updateMatrixWorld();

    const evaluator = new Evaluator();
    evaluator.attributes = ["position", "normal", "color"];

    const csgOp =
      op === "SUBTRACT"
        ? SUBTRACTION
        : op === "UNION"
          ? ADDITION
          : INTERSECTION;

    const resultBrush = evaluator.evaluate(brushA, brushB, csgOp);
    geomA.dispose();
    geomB.dispose();

    const rawResult = resultBrush.geometry;
    if (
      !rawResult ||
      !rawResult.getAttribute("position") ||
      rawResult.getAttribute("position").count === 0
    ) {
      rawResult?.dispose();
      return null;
    }

    const finalGeom = rawResult.index
      ? rawResult.toNonIndexed()
      : rawResult.clone();
    rawResult.dispose();
    finalGeom.computeVertexNormals();

    const pos = finalGeom.getAttribute("position");
    if (!finalGeom.getAttribute("color")) {
      const fallback = new Float32Array(pos.count * 3).fill(0.9);
      finalGeom.setAttribute("color", new THREE.BufferAttribute(fallback, 3));
    }

    return finalGeom;
  }
}
