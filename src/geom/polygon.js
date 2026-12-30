import * as THREE from "three";

export function openRing(ring) {
  if (
    ring.length > 1 &&
    ring[0].x === ring[ring.length - 1].x &&
    ring[0].z === ring[ring.length - 1].z
  ) {
    return ring.slice(0, -1);
  }
  return ring.slice();
}

function closeRing(ring) {
  if (!ring.length) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first.x === last.x && first.z === last.z) return ring;
  return [...ring, { x: first.x, z: first.z }];
}

function clipEdge(ring, inside, intersect) {
  if (!ring.length) return [];
  const out = [];
  let prev = ring[ring.length - 1];
  let prevIn = inside(prev);
  for (const cur of ring) {
    const curIn = inside(cur);
    if (curIn) {
      if (!prevIn) out.push(intersect(prev, cur));
      out.push(cur);
    } else if (prevIn) {
      out.push(intersect(prev, cur));
    }
    prev = cur;
    prevIn = curIn;
  }
  return out;
}

function clipRingToTerrain(ring, halfX, halfZ) {
  const pts = openRing(ring);
  const clipX = (a, b, x) => {
    const t = (x - a.x) / (b.x - a.x);
    return { x, z: a.z + t * (b.z - a.z) };
  };
  const clipZ = (a, b, z) => {
    const t = (z - a.z) / (b.z - a.z);
    return { x: a.x + t * (b.x - a.x), z };
  };
  let clipped = clipEdge(pts, (p) => p.x >= -halfX, (a, b) => clipX(a, b, -halfX));
  clipped = clipEdge(clipped, (p) => p.x <= halfX, (a, b) => clipX(a, b, halfX));
  clipped = clipEdge(clipped, (p) => p.z >= -halfZ, (a, b) => clipZ(a, b, -halfZ));
  clipped = clipEdge(clipped, (p) => p.z <= halfZ, (a, b) => clipZ(a, b, halfZ));
  if (clipped.length < 3) return [];
  return closeRing(clipped);
}

export function clipPolygonToTerrain(rings, halfX, halfZ) {
  const outer = clipRingToTerrain(rings[0], halfX, halfZ);
  if (outer.length < 4) return null;
  const clipped = [outer];
  for (let h = 1; h < rings.length; h++) {
    const hole = clipRingToTerrain(rings[h], halfX, halfZ);
    if (hole.length >= 4) clipped.push(hole);
  }
  return clipped;
}

function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].x;
    const zi = ring[i].z;
    const xj = ring[j].x;
    const zj = ring[j].z;
    const denom = zj - zi || 1e-12;
    const intersect =
      zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / denom + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function pointInPolygon(x, z, rings) {
  if (!rings.length || !pointInRing(x, z, rings[0])) return false;
  for (let h = 1; h < rings.length; h++) {
    if (pointInRing(x, z, rings[h])) return false;
  }
  return true;
}

function distPointToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  if (len2 === 0) return Math.hypot(px - ax, pz - az);
  let t = ((px - ax) * dx + (pz - az) * dz) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

export function distanceToPolygonBoundary(x, z, rings) {
  let minD = Infinity;
  for (const ring of rings) {
    const pts = openRing(ring);
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const d = distPointToSegment(x, z, pts[j].x, pts[j].z, pts[i].x, pts[i].z);
      if (d < minD) minD = d;
    }
  }
  return minD;
}

export function polygonBounds(rings) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of rings[0]) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  return { minX, maxX, minZ, maxZ };
}

function ringArea(ring) {
  let area = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    area += ring[j].x * ring[i].z - ring[i].x * ring[j].z;
  }
  return area / 2;
}

function ensureWinding(ring, clockwise) {
  const isClockwise = ringArea(ring) < 0;
  if (isClockwise === clockwise) return ring;
  return ring.slice().reverse();
}

export function shapeFromPolygon(rings) {
  const outer = ensureWinding(rings[0], false);
  const shape = new THREE.Shape();
  shape.moveTo(outer[0].x, -outer[0].z);
  for (let i = 1; i < outer.length; i++) {
    shape.lineTo(outer[i].x, -outer[i].z);
  }
  for (let h = 1; h < rings.length; h++) {
    const holeRing = ensureWinding(rings[h], true);
    const hole = new THREE.Path();
    hole.moveTo(holeRing[0].x, -holeRing[0].z);
    for (let i = 1; i < holeRing.length; i++) {
      hole.lineTo(holeRing[i].x, -holeRing[i].z);
    }
    shape.holes.push(hole);
  }
  return { shape, outer };
}
