import { countLeafNodes } from '../data/tree';

import type { TreeNode } from '../data/types';

export type Camera = { yaw: number; pitch: number; zoom: number; x: number; y: number };

export type Position = { x: number; y: number; z: number };

type Point = Position & {
  item: TreeNode;
  parent: number;
  depth: number;
};

// Allocate angular space by subtree size, then fan siblings out in depth.
export function layoutSpace(root: TreeNode) {
  const points: Point[] = [];
  function visit(item: TreeNode, parent: number, depth: number, start: number, arc: number) {
    const angle = start + arc / 2;
    const radius = depth + (item.children.length || !depth ? 0 : 0.2);
    const index = points.length;
    points.push({
      item, parent, depth,
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
      z: depth ? points[parent].z * 0.55 + Math.sin(index * 2.4) * 0.72 : 0,
    });
    const weights = item.children.map(child => Math.pow(countLeafNodes(child), 0.8));
    const total = weights.reduce((a, b) => a + b, 0);
    let cursor = start;
    item.children.forEach((child, i) => {
      const span = arc * weights[i] / total;
      visit(child, index, depth + 1, cursor, span);
      cursor += span;
    });
  }
  if (root.node.id === 'all') {
    // Give each domain its own local origin to separate dense branches.
    points.push({ item: root, parent: -1, depth: 0, x: 0, y: 0, z: 0 });
    root.children.forEach((domain, i) => {
      const angle = 2 * Math.PI * i / root.children.length;
      const offset = points.length;
      for (const p of layoutSpace(domain)) {
        points.push({
          ...p, parent: p.parent < 0 ? 0 : p.parent + offset, depth: p.depth + 1,
          x: 3.1 * Math.cos(angle) + p.x * 0.38,
          y: 2.6 * Math.sin(angle) + p.y * 0.38,
          z: 0.6 * Math.sin(2 * angle) + p.z * 0.38,
        });
      }
    });
  } else {
    visit(root, -1, 0, -Math.PI / 2, 2 * Math.PI);
  }
  return points;
}

export function project(points: Point[], camera: Camera, width: number, height: number, positions: Map<TreeNode, Position>) {
  const { yaw, pitch, zoom } = camera;
  const rotated = points.map(point => {
    const p = { ...point, ...positions.get(point.item) };
    const x = p.x * Math.cos(yaw) + p.z * Math.sin(yaw);
    const z = p.z * Math.cos(yaw) - p.x * Math.sin(yaw);
    const y = p.y * Math.cos(pitch) - z * Math.sin(pitch);
    const depth = p.y * Math.sin(pitch) + z * Math.cos(pitch);
    const scale = 12 / (12 - depth);
    return { ...p, x: x * scale, y: y * scale, z: depth, scale };
  });
  const extent = Math.max(1, ...points.map(p => Math.hypot(p.x, p.y)));
  const overview = points[0].item.node.id === 'all';
  const stretch = Math.max(1, Math.min(overview ? 1.5 : 1.25, width / height * 0.78));
  const unit = Math.min(width * 0.41 / stretch, height * (overview ? 0.46 : 0.39)) / extent * zoom;
  return rotated.map(p => ({
    ...p,
    unit, stretch,
    x: width / 2 + camera.x + p.x * unit * stretch,
    y: height / 2 + camera.y + p.y * unit,
    r: (p.parent < 0 ? 14 : p.item.children.length ? 9 : 5.5) * p.scale *
      (overview && p.depth > 1 ? Math.min(1, 0.53 * Math.sqrt(zoom)) : 1),
  }));
}

// Unproject the pointer onto the original view plane, then undo pitch and yaw.
export function dragPosition(point: ReturnType<typeof project>[number], camera: Camera,
  width: number, height: number, dx: number, dy: number, depthOnly: boolean): Position {
  const { yaw, pitch } = camera;
  const { unit, stretch, scale } = point;
  const depth = point.z - (depthOnly ? dy / unit : 0);
  const x = (point.x - width / 2 - camera.x + (depthOnly ? 0 : dx)) / (unit * stretch * scale);
  const y = (point.y - height / 2 - camera.y + (depthOnly ? 0 : dy)) / (unit * scale);
  const z = depth * Math.cos(pitch) - y * Math.sin(pitch);
  // Keep the point inside the camera distance even after later rotations.
  const limit = Math.min(1, 9 / Math.hypot(x, y, depth));
  return {
    x: (x * Math.cos(yaw) - z * Math.sin(yaw)) * limit,
    y: (y * Math.cos(pitch) + depth * Math.sin(pitch)) * limit,
    z: (z * Math.cos(yaw) + x * Math.sin(yaw)) * limit,
  };
}
