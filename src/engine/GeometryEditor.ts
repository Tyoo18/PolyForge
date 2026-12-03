import * as THREE from "three";
import {
  Evaluator,
  Brush,
  SUBTRACTION,
  ADDITION,
  INTERSECTION,
} from "three-bvh-csg";
import type { BooleanOperation, ProportionalFalloff } from "../types/editor";
import { useEditorStore } from "../store/useEditorStore";

export interface QuadEdge {
  a: THREE.Vector3;
  b: THREE.Vector3;
}

interface TriRecord {
  verts: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  colors: [THREE.Color, THREE.Color, THREE.Color];
  normal: THREE.Vector3;
}

const vKey = (v: THREE.Vector3) =>
  `${Math.round(v.x * 10000)},${Math.round(v.y * 10000)},${Math.round(v.z * 10000)}`;

const eKey = (a: THREE.Vector3, b: THREE.Vector3) => {
  const ka = vKey(a);
  const kb = vKey(b);
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
};

export class GeometryEditor {
  private static readTriangles(geom: THREE.BufferGeometry): TriRecord[] {
    const pos = geom.getAttribute("position");
    const col = geom.getAttribute("color");
    const triCount = Math.floor(pos.count / 3);
    const list: TriRecord[] = [];

    for (let t = 0; t < triCount; t++) {
      const i0 = t * 3;
      const i1 = t * 3 + 1;
      const i2 = t * 3 + 2;

      const v0 = new THREE.Vector3().fromBufferAttribute(pos, i0);
      const v1 = new THREE.Vector3().fromBufferAttribute(pos, i1);
      const v2 = new THREE.Vector3().fromBufferAttribute(pos, i2);

      const c0 = col
        ? new THREE.Color().fromBufferAttribute(col, i0)
        : new THREE.Color("#e4e4e7");
      const c1 = col
        ? new THREE.Color().fromBufferAttribute(col, i1)
        : new THREE.Color("#e4e4e7");
      const c2 = col
        ? new THREE.Color().fromBufferAttribute(col, i2)
        : new THREE.Color("#e4e4e7");

      const normal = new THREE.Vector3()
        .subVectors(v1, v0)
        .cross(new THREE.Vector3().subVectors(v2, v0))
        .normalize();

      list.push({ verts: [v0, v1, v2], colors: [c0, c1, c2], normal });
    }
    return list;
  }

  private static writeTriangles(geom: THREE.BufferGeometry, tris: TriRecord[]) {
    const count = tris.length * 3;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);

    for (let t = 0; t < tris.length; t++) {
      const { verts, colors: cols } = tris[t];
      for (let k = 0; k < 3; k++) {
        const idx = (t * 3 + k) * 3;
        positions[idx] = verts[k].x;
        positions[idx + 1] = verts[k].y;
        positions[idx + 2] = verts[k].z;

        colors[idx] = cols[k].r;
        colors[idx + 1] = cols[k].g;
        colors[idx + 2] = cols[k].b;
      }
    }

    geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geom.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geom.computeVertexNormals();
    geom.computeBoundingBox();
    geom.computeBoundingSphere();
  }

  public static getUniqueVertices(geom: THREE.BufferGeometry): THREE.Vector3[] {
    const pos = geom.getAttribute("position");
    const seen = new Map<string, THREE.Vector3>();
    for (let i = 0; i < pos.count; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(pos, i);
      const k = vKey(v);
      if (!seen.has(k)) {
        seen.set(k, v);
      }
    }
    return Array.from(seen.values());
  }

  public static getUniqueQuadEdges(geom: THREE.BufferGeometry): QuadEdge[] {
    const tris = this.readTriangles(geom);
    const edgeUse = new Map<
      string,
      {
        a: THREE.Vector3;
        b: THREE.Vector3;
        tris: number[];
        isLongest: boolean[];
      }
    >();

    tris.forEach((tri, tIdx) => {
      const pairs: [THREE.Vector3, THREE.Vector3][] = [
        [tri.verts[0], tri.verts[1]],
        [tri.verts[1], tri.verts[2]],
        [tri.verts[2], tri.verts[0]],
      ];
      const lengths = pairs.map(([p, q]) => p.distanceTo(q));
      const maxLen = Math.max(...lengths);

      pairs.forEach(([a, b], pIdx) => {
        const k = eKey(a, b);
        const isLongest = lengths[pIdx] >= maxLen - 1e-5;
        const entry = edgeUse.get(k);
        if (!entry) {
          edgeUse.set(k, {
            a: a.clone(),
            b: b.clone(),
            tris: [tIdx],
            isLongest: [isLongest],
          });
        } else {
          entry.tris.push(tIdx);
          entry.isLongest.push(isLongest);
        }
      });
    });

    const result: QuadEdge[] = [];
    for (const entry of edgeUse.values()) {
      if (entry.tris.length === 2) {
        const n1 = tris[entry.tris[0]].normal;
        const n2 = tris[entry.tris[1]].normal;
        const coplanar = n1.dot(n2) > 0.85;
        if (coplanar && entry.isLongest[0] && entry.isLongest[1]) {
          continue; // Skip internal quad diagonal
        }
      }
      result.push({ a: entry.a, b: entry.b });
    }
    return result;
  }

  public static getQuadWireframePositions(
    geom: THREE.BufferGeometry,
  ): Float32Array {
    const edges = this.getUniqueQuadEdges(geom);
    const arr = new Float32Array(edges.length * 6);
    for (let i = 0; i < edges.length; i++) {
      arr[i * 6] = edges[i].a.x;
      arr[i * 6 + 1] = edges[i].a.y;
      arr[i * 6 + 2] = edges[i].a.z;
      arr[i * 6 + 3] = edges[i].b.x;
      arr[i * 6 + 4] = edges[i].b.y;
      arr[i * 6 + 5] = edges[i].b.z;
    }
    return arr;
  }

  public static getConnectedQuadTriangles(
    geom: THREE.BufferGeometry,
    faceIndex: number,
  ): number[] {
    const tris = this.readTriangles(geom);
    if (faceIndex < 0 || faceIndex >= tris.length) return [];

    const target = tris[faceIndex];
    const targetEdges = [
      eKey(target.verts[0], target.verts[1]),
      eKey(target.verts[1], target.verts[2]),
      eKey(target.verts[2], target.verts[0]),
    ];

    for (let i = 0; i < tris.length; i++) {
      if (i === faceIndex) continue;
      if (tris[i].normal.dot(target.normal) <= 0.85) continue;
      const otherEdges = [
        eKey(tris[i].verts[0], tris[i].verts[1]),
        eKey(tris[i].verts[1], tris[i].verts[2]),
        eKey(tris[i].verts[2], tris[i].verts[0]),
      ];
      if (targetEdges.some((e) => otherEdges.includes(e))) {
        return [faceIndex, i];
      }
    }
    return [faceIndex];
  }

  public static symmetrizeQuadDiagonals(mesh: THREE.Mesh) {
    const tris = this.readTriangles(mesh.geometry);
    if (tris.length < 2) return;

    const edgeUse = new Map<
      string,
      { triIdx: number; edgeIdx: number; isLongest: boolean }[]
    >();

    tris.forEach((tri, tIdx) => {
      const pairs: [THREE.Vector3, THREE.Vector3][] = [
        [tri.verts[0], tri.verts[1]],
        [tri.verts[1], tri.verts[2]],
        [tri.verts[2], tri.verts[0]],
      ];
      const lengths = pairs.map(([p, q]) => p.distanceTo(q));
      const maxLen = Math.max(...lengths);

      pairs.forEach(([a, b], edgeIdx) => {
        const k = eKey(a, b);
        const isLongest = lengths[edgeIdx] >= maxLen - 1e-4;
        const list = edgeUse.get(k);
        if (!list) {
          edgeUse.set(k, [{ triIdx: tIdx, edgeIdx, isLongest }]);
        } else {
          list.push({ triIdx: tIdx, edgeIdx, isLongest });
        }
      });
    });

    const consumed = new Set<number>();
    const nextTris: TriRecord[] = [];
    let changed = false;

    for (const entries of edgeUse.values()) {
      if (entries.length !== 2) continue;
      const [e0, e1] = entries;
      if (consumed.has(e0.triIdx) || consumed.has(e1.triIdx)) continue;
      if (!e0.isLongest || !e1.isLongest) continue;

      const t0 = tris[e0.triIdx];
      const t1 = tris[e1.triIdx];
      if (t0.normal.dot(t1.normal) <= 0.75) continue;

      consumed.add(e0.triIdx);
      consumed.add(e1.triIdx);

      const i0A = e0.edgeIdx;
      const i0B = (e0.edgeIdx + 1) % 3;
      const i0Opp = (e0.edgeIdx + 2) % 3;
      const i1Opp = (e1.edgeIdx + 2) % 3;

      const q0 = t0.verts[i0A].clone();
      const q1 = t1.verts[i1Opp].clone();
      const q2 = t0.verts[i0B].clone();
      const q3 = t0.verts[i0Opp].clone();

      const c0 = t0.colors[i0A].clone();
      const c1 = t1.colors[i1Opp].clone();
      const c2 = t0.colors[i0B].clone();
      const c3 = t0.colors[i0Opp].clone();

      const cx = (q0.x + q1.x + q2.x + q3.x) * 0.25;

      const diagA = new THREE.Vector3().subVectors(q2, q0);
      const diagB = new THREE.Vector3().subVectors(q3, q1);
      const slant = (d: THREE.Vector3) =>
        Math.abs(d.y) > 1e-3 ? d.x * d.y : d.x * d.z;

      let useDiagB = false;
      if (cx > 1e-4) {
        if (slant(diagA) < -1e-6 && slant(diagB) > 1e-6) useDiagB = true;
      } else if (cx < -1e-4) {
        if (slant(diagA) > 1e-6 && slant(diagB) < -1e-6) useDiagB = true;
      }

      if (useDiagB) {
        changed = true;
        nextTris.push(
          {
            verts: [q1.clone(), q2.clone(), q3.clone()],
            colors: [c1.clone(), c2.clone(), c3.clone()],
            normal: new THREE.Vector3(),
          },
          {
            verts: [q1.clone(), q3.clone(), q0.clone()],
            colors: [c1.clone(), c3.clone(), c0.clone()],
            normal: new THREE.Vector3(),
          },
        );
      } else {
        nextTris.push(t0, t1);
      }
    }

    if (!changed) return;

    for (let i = 0; i < tris.length; i++) {
      if (!consumed.has(i)) {
        nextTris.push(tris[i]);
      }
    }

    this.writeTriangles(mesh.geometry, nextTris);
  }

  private static evalFalloff(t: number, curve: ProportionalFalloff): number {
    if (curve === "LINEAR") return t;
    if (curve === "SHARP") return t * t;
    return t * t * (3 - 2 * t);
  }

  public static transformWeldedPoints(
    mesh: THREE.Mesh,
    targetPoints: THREE.Vector3[],
    localDelta: THREE.Matrix4,
    mirrorX: boolean,
    basePositions?: Float32Array,
  ) {
    if (targetPoints.length === 0) return;

    const { proportionalEnabled, proportionalRadius, proportionalFalloff } =
      useEditorStore.getState();

    const pos = mesh.geometry.getAttribute("position");
    const flipX = new THREE.Matrix4().makeScale(-1, 1, 1);
    const mirroredDelta = new THREE.Matrix4()
      .multiplyMatrices(flipX, localDelta)
      .multiply(flipX);

    const v = new THREE.Vector3();
    const readBase = (idx: number, out: THREE.Vector3) => {
      if (basePositions && basePositions.length >= (idx + 1) * 3) {
        out.set(
          basePositions[idx * 3],
          basePositions[idx * 3 + 1],
          basePositions[idx * 3 + 2],
        );
      } else {
        out.fromBufferAttribute(pos, idx);
      }
    };

    if (proportionalEnabled && proportionalRadius > 1e-5) {
      const mirroredTargets = mirrorX
        ? targetPoints
            .filter((pt) => Math.abs(pt.x) > 1e-4)
            .map((pt) => new THREE.Vector3(-pt.x, pt.y, pt.z))
        : [];

      for (let i = 0; i < pos.count; i++) {
        readBase(i, v);
        const isCenterLine = Math.abs(v.x) <= 1e-4;

        let minPrimaryDist = Infinity;
        for (const pt of targetPoints) {
          const d = v.distanceTo(pt);
          if (d < minPrimaryDist) minPrimaryDist = d;
        }

        let minMirrorDist = Infinity;
        for (const mpt of mirroredTargets) {
          const d = v.distanceTo(mpt);
          if (d < minMirrorDist) minMirrorDist = d;
        }

        const closestDist = Math.min(minPrimaryDist, minMirrorDist);
        if (closestDist >= proportionalRadius) {
          pos.setXYZ(i, v.x, v.y, v.z);
          continue;
        }

        const t = Math.max(
          0,
          Math.min(1, 1 - closestDist / proportionalRadius),
        );
        const weight = this.evalFalloff(t, proportionalFalloff);

        const useMirroredDelta =
          mirrorX && !isCenterLine && minMirrorDist < minPrimaryDist - 1e-6;
        const deltaMatrix = useMirroredDelta ? mirroredDelta : localDelta;

        const targetPos = v.clone().applyMatrix4(deltaMatrix);
        v.lerp(targetPos, weight);

        if (mirrorX && isCenterLine) {
          v.x = 0;
        }
        pos.setXYZ(i, v.x, v.y, v.z);
      }
    } else {
      for (let i = 0; i < pos.count; i++) {
        readBase(i, v);

        let matchedPrimary = false;
        let isCenterLine = false;

        for (const pt of targetPoints) {
          if (v.distanceTo(pt) < 1e-4) {
            matchedPrimary = true;
            if (Math.abs(pt.x) <= 1e-4) isCenterLine = true;
            break;
          }
        }

        if (matchedPrimary) {
          v.applyMatrix4(localDelta);
          if (mirrorX && isCenterLine) {
            v.x = 0;
          }
          pos.setXYZ(i, v.x, v.y, v.z);
          continue;
        }

        if (mirrorX && Math.abs(v.x) > 1e-4) {
          const matchedMirror = targetPoints.some(
            (pt) =>
              Math.abs(pt.x) > 1e-4 &&
              Math.abs(v.x - -pt.x) < 1e-4 &&
              Math.abs(v.y - pt.y) < 1e-4 &&
              Math.abs(v.z - pt.z) < 1e-4,
          );
          if (matchedMirror) {
            v.applyMatrix4(mirroredDelta);
            pos.setXYZ(i, v.x, v.y, v.z);
            continue;
          }
        }

        pos.setXYZ(i, v.x, v.y, v.z);
      }
    }

    pos.needsUpdate = true;
    if (mirrorX && !basePositions) {
      this.symmetrizeQuadDiagonals(mesh);
    } else {
      mesh.geometry.computeVertexNormals();
      mesh.geometry.computeBoundingBox();
      mesh.geometry.computeBoundingSphere();
    }
  }

  public static shiftPivot(obj: THREE.Object3D, newWorldPivot: THREE.Vector3) {
    obj.updateWorldMatrix(true, true);
    const oldMatrixWorld = obj.matrixWorld.clone();

    if (obj.parent) {
      obj.position.copy(obj.parent.worldToLocal(newWorldPivot.clone()));
    } else {
      obj.position.copy(newWorldPivot);
    }
    obj.updateWorldMatrix(true, false);

    const deltaLocal = new THREE.Matrix4().multiplyMatrices(
      obj.matrixWorld.clone().invert(),
      oldMatrixWorld,
    );

    if (obj instanceof THREE.Mesh) {
      obj.geometry.applyMatrix4(deltaLocal);
      obj.geometry.computeBoundingBox();
      obj.geometry.computeBoundingSphere();
    } else {
      for (const child of obj.children) {
        child.applyMatrix4(deltaLocal);
      }
    }
  }

  public static sliceMeshAxis(
    mesh: THREE.Mesh,
    axis: "x" | "y" | "z",
    mirrorX: boolean,
  ) {
    mesh.geometry.computeBoundingBox();
    const bbox = mesh.geometry.boundingBox;
    if (!bbox) return;

    let cutCoord = (bbox.min[axis] + bbox.max[axis]) * 0.5;
    if (axis === "x" && mirrorX && bbox.min.x < -1e-4 && bbox.max.x > 1e-4) {
      cutCoord = 0;
    }

    const tris = this.readTriangles(mesh.geometry);
    const nextTris: TriRecord[] = [];
    const eps = 1e-5;

    for (const tri of tris) {
      const d = tri.verts.map((v) => v[axis] - cutCoord);
      const posIdx: number[] = [];
      const negIdx: number[] = [];

      for (let i = 0; i < 3; i++) {
        if (d[i] > eps) posIdx.push(i);
        else if (d[i] < -eps) negIdx.push(i);
      }

      if (posIdx.length === 0 || negIdx.length === 0) {
        nextTris.push(tri);
        continue;
      }

      const loneIdx = posIdx.length === 1 ? posIdx[0] : negIdx[0];
      const iA = loneIdx;
      const iB = (loneIdx + 1) % 3;
      const iC = (loneIdx + 2) % 3;

      const tAB = d[iA] / (d[iA] - d[iB]);
      const tAC = d[iA] / (d[iA] - d[iC]);

      const pAB = new THREE.Vector3().lerpVectors(
        tri.verts[iA],
        tri.verts[iB],
        tAB,
      );
      const pAC = new THREE.Vector3().lerpVectors(
        tri.verts[iA],
        tri.verts[iC],
        tAC,
      );
      const cAB = new THREE.Color().lerpColors(
        tri.colors[iA],
        tri.colors[iB],
        tAB,
      );
      const cAC = new THREE.Color().lerpColors(
        tri.colors[iA],
        tri.colors[iC],
        tAC,
      );

      nextTris.push(
        {
          verts: [tri.verts[iA].clone(), pAB.clone(), pAC.clone()],
          colors: [tri.colors[iA].clone(), cAB.clone(), cAC.clone()],
          normal: tri.normal.clone(),
        },
        {
          verts: [pAB.clone(), tri.verts[iB].clone(), tri.verts[iC].clone()],
          colors: [cAB.clone(), tri.colors[iB].clone(), tri.colors[iC].clone()],
          normal: tri.normal.clone(),
        },
        {
          verts: [pAB.clone(), tri.verts[iC].clone(), pAC.clone()],
          colors: [cAB.clone(), tri.colors[iC].clone(), cAC.clone()],
          normal: tri.normal.clone(),
        },
      );
    }

    this.writeTriangles(mesh.geometry, nextTris);
    if (mirrorX) this.symmetrizeQuadDiagonals(mesh);
  }

  public static extrudeFaces(
    mesh: THREE.Mesh,
    triIndices: number[],
    distance: number,
    mirrorX: boolean,
  ): number[] {
    const tris = this.readTriangles(mesh.geometry);
    const selectedSet = new Set<number>(
      triIndices.filter((i) => i >= 0 && i < tris.length),
    );
    if (selectedSet.size === 0) return [];

    if (mirrorX) {
      const initialCentroids = Array.from(selectedSet).map((idx) =>
        new THREE.Vector3()
          .add(tris[idx].verts[0])
          .add(tris[idx].verts[1])
          .add(tris[idx].verts[2])
          .divideScalar(3),
      );

      for (let i = 0; i < tris.length; i++) {
        if (selectedSet.has(i)) continue;
        const c = new THREE.Vector3()
          .add(tris[i].verts[0])
          .add(tris[i].verts[1])
          .add(tris[i].verts[2])
          .divideScalar(3);

        const isMirrored = initialCentroids.some(
          (ic) =>
            Math.abs(ic.x) > 1e-4 &&
            Math.abs(c.x - -ic.x) < 1e-3 &&
            Math.abs(c.y - ic.y) < 1e-3 &&
            Math.abs(c.z - ic.z) < 1e-3,
        );
        if (isMirrored) {
          selectedSet.add(i);
        }
      }
    }

    const visited = new Set<number>();
    const components: number[][] = [];

    for (const startIdx of selectedSet) {
      if (visited.has(startIdx)) continue;
      const comp: number[] = [];
      const queue = [startIdx];
      visited.add(startIdx);

      while (queue.length > 0) {
        const curr = queue.shift()!;
        comp.push(curr);
        const currEdges = [
          eKey(tris[curr].verts[0], tris[curr].verts[1]),
          eKey(tris[curr].verts[1], tris[curr].verts[2]),
          eKey(tris[curr].verts[2], tris[curr].verts[0]),
        ];

        for (const candidate of selectedSet) {
          if (visited.has(candidate)) continue;
          const candEdges = [
            eKey(tris[candidate].verts[0], tris[candidate].verts[1]),
            eKey(tris[candidate].verts[1], tris[candidate].verts[2]),
            eKey(tris[candidate].verts[2], tris[candidate].verts[0]),
          ];
          if (currEdges.some((e) => candEdges.includes(e))) {
            visited.add(candidate);
            queue.push(candidate);
          }
        }
      }
      components.push(comp);
    }

    const keptTris: TriRecord[] = [];
    for (let i = 0; i < tris.length; i++) {
      if (!selectedSet.has(i)) {
        keptTris.push(tris[i]);
      }
    }

    const newTopIndices: number[] = [];

    for (const comp of components) {
      const avgNormal = new THREE.Vector3();
      for (const idx of comp) {
        avgNormal.add(tris[idx].normal);
      }
      if (avgNormal.lengthSq() < 1e-8) avgNormal.set(0, 1, 0);
      avgNormal.normalize();
      const offsetVec = avgNormal.clone().multiplyScalar(distance);

      const edgeCounts = new Map<
        string,
        {
          a: THREE.Vector3;
          b: THREE.Vector3;
          colA: THREE.Color;
          colB: THREE.Color;
          count: number;
        }
      >();

      for (const idx of comp) {
        const t = tris[idx];
        const directed: [number, number][] = [
          [0, 1],
          [1, 2],
          [2, 0],
        ];
        for (const [ia, ib] of directed) {
          const k = eKey(t.verts[ia], t.verts[ib]);
          const existing = edgeCounts.get(k);
          if (existing) {
            existing.count++;
          } else {
            edgeCounts.set(k, {
              a: t.verts[ia],
              b: t.verts[ib],
              colA: t.colors[ia],
              colB: t.colors[ib],
              count: 1,
            });
          }
        }
      }

      for (const idx of comp) {
        const t = tris[idx];
        const topV: [THREE.Vector3, THREE.Vector3, THREE.Vector3] = [
          t.verts[0].clone().add(offsetVec),
          t.verts[1].clone().add(offsetVec),
          t.verts[2].clone().add(offsetVec),
        ];
        if (mirrorX) {
          for (let k = 0; k < 3; k++) {
            if (Math.abs(t.verts[k].x) <= 1e-4) topV[k].x = 0;
          }
        }
        newTopIndices.push(keptTris.length);
        keptTris.push({
          verts: topV,
          colors: [
            t.colors[0].clone(),
            t.colors[1].clone(),
            t.colors[2].clone(),
          ],
          normal: t.normal.clone(),
        });
      }

      for (const edge of edgeCounts.values()) {
        if (edge.count !== 1) continue;
        const b0 = edge.a.clone();
        const b1 = edge.b.clone();
        const t0 = edge.a.clone().add(offsetVec);
        const t1 = edge.b.clone().add(offsetVec);
        if (mirrorX) {
          if (Math.abs(b0.x) <= 1e-4) t0.x = 0;
          if (Math.abs(b1.x) <= 1e-4) t1.x = 0;
        }

        keptTris.push(
          {
            verts: [b0, b1, t1.clone()],
            colors: [edge.colA.clone(), edge.colB.clone(), edge.colB.clone()],
            normal: new THREE.Vector3(),
          },
          {
            verts: [b0.clone(), t1, t0],
            colors: [edge.colA.clone(), edge.colB.clone(), edge.colA.clone()],
            normal: new THREE.Vector3(),
          },
        );
      }
    }

    this.writeTriangles(mesh.geometry, keptTris);
    return newTopIndices;
  }

  public static subdivideMesh(mesh: THREE.Mesh, mirrorX: boolean) {
    const tris = this.readTriangles(mesh.geometry);
    const nextTris: TriRecord[] = [];

    for (const t of tris) {
      const [v0, v1, v2] = t.verts;
      const [c0, c1, c2] = t.colors;

      const m01 = new THREE.Vector3().addVectors(v0, v1).multiplyScalar(0.5);
      const m12 = new THREE.Vector3().addVectors(v1, v2).multiplyScalar(0.5);
      const m20 = new THREE.Vector3().addVectors(v2, v0).multiplyScalar(0.5);

      if (mirrorX) {
        if (Math.abs(m01.x) <= 1e-4) m01.x = 0;
        if (Math.abs(m12.x) <= 1e-4) m12.x = 0;
        if (Math.abs(m20.x) <= 1e-4) m20.x = 0;
      }

      const cm01 = new THREE.Color().lerpColors(c0, c1, 0.5);
      const cm12 = new THREE.Color().lerpColors(c1, c2, 0.5);
      const cm20 = new THREE.Color().lerpColors(c2, c0, 0.5);

      nextTris.push(
        {
          verts: [v0.clone(), m01.clone(), m20.clone()],
          colors: [c0.clone(), cm01.clone(), cm20.clone()],
          normal: t.normal.clone(),
        },
        {
          verts: [m01.clone(), v1.clone(), m12.clone()],
          colors: [cm01.clone(), c1.clone(), cm12.clone()],
          normal: t.normal.clone(),
        },
        {
          verts: [m20.clone(), m12.clone(), v2.clone()],
          colors: [cm20.clone(), cm12.clone(), c2.clone()],
          normal: t.normal.clone(),
        },
        {
          verts: [m01, m12, m20],
          colors: [cm01, cm12, cm20],
          normal: t.normal.clone(),
        },
      );
    }

    this.writeTriangles(mesh.geometry, nextTris);
    if (mirrorX) this.symmetrizeQuadDiagonals(mesh);
  }

  public static smoothSubdivideMesh(mesh: THREE.Mesh, mirrorX: boolean) {
    const tris = this.readTriangles(mesh.geometry);
    if (tris.length === 0) return;

    const uniqueMap = new Map<string, THREE.Vector3>();
    const neighborsMap = new Map<string, Set<string>>();

    const registerVert = (v: THREE.Vector3) => {
      const k = vKey(v);
      if (!uniqueMap.has(k)) {
        uniqueMap.set(k, v.clone());
        neighborsMap.set(k, new Set<string>());
      }
      return k;
    };

    for (const t of tris) {
      t.verts.forEach(registerVert);
    }

    const quadEdges = this.getUniqueQuadEdges(mesh.geometry);
    for (const edge of quadEdges) {
      const ka = registerVert(edge.a);
      const kb = registerVert(edge.b);
      if (ka !== kb) {
        neighborsMap.get(ka)!.add(kb);
        neighborsMap.get(kb)!.add(ka);
      }
    }

    for (const t of tris) {
      const keys = t.verts.map(vKey);
      for (let i = 0; i < 3; i++) {
        const ka = keys[i];
        const kb = keys[(i + 1) % 3];
        if (neighborsMap.get(ka)!.size === 0) neighborsMap.get(ka)!.add(kb);
        if (neighborsMap.get(kb)!.size === 0) neighborsMap.get(kb)!.add(ka);
      }
    }

    const smoothedMap = new Map<string, THREE.Vector3>();
    for (const [k, orig] of uniqueMap.entries()) {
      const nbrKeys = neighborsMap.get(k)!;
      if (nbrKeys.size === 0) {
        smoothedMap.set(k, orig.clone());
        continue;
      }

      const avg = new THREE.Vector3();
      for (const nk of nbrKeys) {
        avg.add(uniqueMap.get(nk)!);
      }
      avg.divideScalar(nbrKeys.size);

      const next = orig.clone().multiplyScalar(0.55).addScaledVector(avg, 0.45);
      if (mirrorX && Math.abs(orig.x) <= 1e-4) {
        next.x = 0;
      }
      smoothedMap.set(k, next);
    }

    const getSmoothed = (v: THREE.Vector3) =>
      (smoothedMap.get(vKey(v)) || v).clone();

    const nextTris: TriRecord[] = [];
    for (const t of tris) {
      const [v0, v1, v2] = t.verts;
      const [c0, c1, c2] = t.colors;

      const s0 = getSmoothed(v0);
      const s1 = getSmoothed(v1);
      const s2 = getSmoothed(v2);

      const rawM01 = new THREE.Vector3().addVectors(v0, v1).multiplyScalar(0.5);
      const rawM12 = new THREE.Vector3().addVectors(v1, v2).multiplyScalar(0.5);
      const rawM20 = new THREE.Vector3().addVectors(v2, v0).multiplyScalar(0.5);

      const smoothM01 = new THREE.Vector3()
        .addVectors(s0, s1)
        .multiplyScalar(0.5);
      const smoothM12 = new THREE.Vector3()
        .addVectors(s1, s2)
        .multiplyScalar(0.5);
      const smoothM20 = new THREE.Vector3()
        .addVectors(s2, s0)
        .multiplyScalar(0.5);

      const m01 = rawM01.multiplyScalar(0.25).addScaledVector(smoothM01, 0.75);
      const m12 = rawM12.multiplyScalar(0.25).addScaledVector(smoothM12, 0.75);
      const m20 = rawM20.multiplyScalar(0.25).addScaledVector(smoothM20, 0.75);

      if (mirrorX) {
        if (Math.abs(m01.x) <= 1e-4) m01.x = 0;
        if (Math.abs(m12.x) <= 1e-4) m12.x = 0;
        if (Math.abs(m20.x) <= 1e-4) m20.x = 0;
      }

      const cm01 = new THREE.Color().lerpColors(c0, c1, 0.5);
      const cm12 = new THREE.Color().lerpColors(c1, c2, 0.5);
      const cm20 = new THREE.Color().lerpColors(c2, c0, 0.5);

      nextTris.push(
        {
          verts: [s0.clone(), m01.clone(), m20.clone()],
          colors: [c0.clone(), cm01.clone(), cm20.clone()],
          normal: new THREE.Vector3(),
        },
        {
          verts: [m01.clone(), s1.clone(), m12.clone()],
          colors: [cm01.clone(), c1.clone(), cm12.clone()],
          normal: new THREE.Vector3(),
        },
        {
          verts: [m20.clone(), m12.clone(), s2.clone()],
          colors: [cm20.clone(), cm12.clone(), c2.clone()],
          normal: new THREE.Vector3(),
        },
        {
          verts: [m01, m12, m20],
          colors: [cm01, cm12, cm20],
          normal: new THREE.Vector3(),
        },
      );
    }

    this.writeTriangles(mesh.geometry, nextTris);
    if (mirrorX) this.symmetrizeQuadDiagonals(mesh);
  }

  public static booleanOperation(
    meshA: THREE.Mesh,
    meshB: THREE.Mesh,
    op: BooleanOperation,
  ): THREE.BufferGeometry | null {
    try {
      meshA.updateWorldMatrix(true, false);
      meshB.updateWorldMatrix(true, false);

      const prepGeom = (mesh: THREE.Mesh) => {
        const g = mesh.geometry.index
          ? mesh.geometry.toNonIndexed()
          : mesh.geometry.clone();
        g.applyMatrix4(mesh.matrixWorld);
        if (!g.getAttribute("normal")) g.computeVertexNormals();
        if (!g.getAttribute("uv")) {
          const count = g.getAttribute("position").count;
          g.setAttribute(
            "uv",
            new THREE.BufferAttribute(new Float32Array(count * 2), 2),
          );
        }
        return g;
      };

      const geomA = prepGeom(meshA);
      const geomB = prepGeom(meshB);

      const brushA = new Brush(geomA);
      const brushB = new Brush(geomB);
      brushA.updateMatrixWorld();
      brushB.updateMatrixWorld();

      const evaluator = new Evaluator();
      evaluator.useGroups = false;
      const csgOp =
        op === "SUBTRACT"
          ? SUBTRACTION
          : op === "UNION"
            ? ADDITION
            : INTERSECTION;

      const resultBrush = evaluator.evaluate(brushA, brushB, csgOp);
      const rawOut = resultBrush.geometry;
      const outGeom = rawOut.index ? rawOut.toNonIndexed() : rawOut.clone();

      const posAttr = outGeom.getAttribute("position");
      if (!posAttr || posAttr.count === 0) return null;

      const srcCol = meshA.geometry.getAttribute("color");
      const baseColor = srcCol
        ? new THREE.Color().fromBufferAttribute(srcCol, 0)
        : new THREE.Color("#e4e4e7");

      const colors = new Float32Array(posAttr.count * 3);
      for (let i = 0; i < posAttr.count; i++) {
        colors[i * 3] = baseColor.r;
        colors[i * 3 + 1] = baseColor.g;
        colors[i * 3 + 2] = baseColor.b;
      }
      outGeom.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      outGeom.computeVertexNormals();
      outGeom.computeBoundingBox();
      outGeom.computeBoundingSphere();

      geomA.dispose();
      geomB.dispose();
      return outGeom;
    } catch {
      return null;
    }
  }
}
