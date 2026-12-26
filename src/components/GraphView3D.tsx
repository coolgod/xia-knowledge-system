import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { LangContext } from '../context';
import { findTreeNode } from '../data/tree';
import { dragPosition, layoutSpace, project } from '../mindmap/space';
import { familiarityColors } from './CheckBadge';
import { FamiliarityLegend } from './FamiliarityLegend';

import type { TreeNode } from '../data/types';
import type { Camera, Position } from '../mindmap/space';

type Props = {
  tree: TreeNode[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
};

const initial: Camera = { yaw: 0.25, pitch: -0.26, zoom: 1, x: 0, y: 0 };

function zoomAt(c: Camera, factor: number, x = 0, y = 0) {
  const zoom = Math.max(0.35, Math.min(12, c.zoom * factor));
  return { ...c, zoom, x: x + (c.x - x) * zoom / c.zoom, y: y + (c.y - y) * zoom / c.zoom };
}

export function GraphView3D({ tree, selectedId, onSelect }: Props) {
  const en = useContext(LangContext) === 'en';
  const all = useMemo<TreeNode>(() => ({
    node: { id: 'all', nameEn: 'All domains', nameCn: '全部领域', type: 'domain' },
    children: tree,
  }), [tree]);
  const selected = findTreeNode(tree, selectedId) ?? all;
  const parentOf = (item: TreeNode) => findParent(all, item) ?? all;
  const root = selected.children.length ? selected : parentOf(selected);
  const points = useMemo(() => layoutSpace(root), [root]);
  const [camera, setCamera] = useState(initial);
  const [hover, setHover] = useState<string | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [positions, setPositions] = useState(() => new Map<TreeNode, Position>());
  const drag = useRef<{
    x: number; y: number; pan: boolean; camera: Camera; moved: boolean;
    point?: ReturnType<typeof project>[number]; depthOnly: boolean;
  } | null>(null);
  const [{ width, height }, resize] = useState({ width: 800, height: 600 });
  const name = ({ node }: TreeNode) => en ? node.nameEn : node.nameCn;

  useEffect(() => {
    setCamera(initial);
    setPositions(new Map());
    drag.current = null;
    setHover(null);
  }, [root]);

  useEffect(() => {
    const el = svg.current!;
    const observer = new ResizeObserver(([entry]) => resize(entry.contentRect));
    observer.observe(el);
    function wheel(e: WheelEvent) {
      e.preventDefault();
      if (drag.current) return;
      const box = el.getBoundingClientRect();
      setCamera(c => zoomAt(c, Math.exp(-e.deltaY * 0.002),
        e.clientX - box.left - box.width / 2, e.clientY - box.top - box.height / 2));
    }
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { observer.disconnect(); el.removeEventListener('wheel', wheel); };
  }, []);

  const projected = project(points, camera, width, height, positions);
  const ordered = [...projected].sort((a, b) => a.z - b.z);
  const active = projected.find(p => p.item.node.id === hover) ?? projected.find(p => p.item === selected);
  const path = new Set<TreeNode>();
  for (let p = active; p; p = projected[p.parent]) path.add(p.item);
  const labels = new Map<TreeNode, { x: number; y: number }>();
  const occupied: { x: number; y: number; w: number }[] = [];
  // Reserve space for the active label first, then branches and nearby leaves.
  for (const p of [...ordered].reverse().sort((a, b) =>
    Number(b === active) - Number(a === active) || a.depth - b.depth)) {
    const w = Array.from(name(p.item)).reduce((n, char) => n + (char.charCodeAt(0) > 255 ? 13 : 7), 8);
    const x = Math.max(w / 2, Math.min(width - w / 2, p.x));
    if (root === all && camera.zoom < 1.6 && p.depth > 1 && p !== active) continue;
    for (const y of [p.y + p.r + 14, p.y - p.r - 14]) {
      if (p !== active && (y > height - 8 || y < 8 || Math.abs(x - p.x) > 30 ||
        occupied.some(b => Math.abs(b.y - y) < 19 && Math.abs(b.x - x) < (b.w + w) / 2) ||
        (p.depth > 1 && projected.some(q => Math.abs(q.x - x) < w / 2 + q.r && Math.abs(q.y - y) < q.r + 7)))) continue;
      occupied.push({ x, y, w });
      labels.set(p.item, { x, y });
      break;
    }
  }

  function select(item: TreeNode) {
    onSelect(item === all ? null : item.node.id);
  }

  return (
    <section className="card flex flex-col min-h-0 p-5 gap-3">
      <div className="flex flex-wrap justify-between gap-2">
        <h2 className="text-[1.05rem]">3D Graph</h2>
        <FamiliarityLegend />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
        {root !== all && <button className="badge" onClick={() => select(all)}>{name(all)}</button>}
        {root.node.type !== 'domain' && <button className="badge" onClick={() => select(parentOf(root))}>
          ↑ {name(parentOf(root))}
        </button>}
        <span>{name(root)} · {points.length - Number(root === all)} {en ? 'nodes' : '个节点'}</span>
      </div>
      <div className="relative flex-1 min-h-0 overflow-hidden rounded-md border border-[#e9e4d9] bg-[radial-gradient(ellipse_at_center,#fffefa,#f8f5ee)]">
        <svg ref={svg} className="absolute inset-0 size-full touch-none select-none cursor-grab active:cursor-grabbing"
          aria-label={en ? '3D knowledge graph' : '三维知识图谱'}
          onPointerDown={e => {
            if (!e.isPrimary) return;
            const id = (e.target as Element).closest('[data-node]')?.getAttribute('data-node');
            const point = e.button === 0 ? projected.find(p => p.item.node.id === id) : undefined;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = {
              x: e.clientX, y: e.clientY, camera, moved: false, point,
              pan: !point && (e.shiftKey || e.button === 2), depthOnly: e.shiftKey,
            };
          }}
          onContextMenu={e => e.preventDefault()}
          onPointerMove={e => {
            const d = drag.current;
            if (!d || !e.isPrimary) return;
            const dx = e.clientX - d.x, dy = e.clientY - d.y;
            if (!d.moved && Math.hypot(dx, dy) < 4) return;
            d.moved = true;
            const c = d.camera;
            if (d.point) {
              const item = d.point.item;
              const location = dragPosition(d.point, c, width, height, dx, dy, d.depthOnly);
              setHover(item.node.id);
              setPositions(prev => new Map(prev).set(item, location));
              return;
            }
            setCamera(d.pan ? { ...c, x: c.x + dx, y: c.y + dy } :
              { ...c, yaw: c.yaw + dx / 135, pitch: c.pitch - dy / 135 });
          }}
          onPointerUp={e => {
            if (!e.isPrimary) return;
            const d = drag.current;
            if (d?.point && !d.moved) select(d.point.item);
            setHover(null);
            drag.current = null;
          }}
          onLostPointerCapture={() => { drag.current = null; }}
          onPointerCancel={() => { drag.current = null; setHover(null); }}
        >
          {ordered.map(p => {
            const parent = projected[p.parent];
            return parent && <line key={p.item.node.id} x1={parent.x} y1={parent.y} x2={p.x} y2={p.y}
              stroke={path.has(p.item) ? '#b67321' : '#7388a4'} strokeWidth={path.has(p.item) ? 2 : 1.2}
              opacity={path.has(p.item) ? 1 : 0.45 * p.scale} />;
          })}
          {ordered.map(p => {
            const { node } = p.item;
            const fill = node.familiarity ? familiarityColors[node.familiarity] :
              node.type === 'concept' ? '#ffc670' : p.parent < 0 ? '#264766' : '#76abd1';
            return <g key={node.id} data-node={node.id} className="cursor-grab active:cursor-grabbing outline-none"
              role="button" tabIndex={0} aria-label={name(p.item)}
              onPointerEnter={() => setHover(node.id)} onPointerLeave={() => setHover(null)}
              onFocus={() => setHover(node.id)} onBlur={() => setHover(null)}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(p.item); }
              }}>
              <circle cx={p.x} cy={p.y} r={p.r + (p.r < 5 ? 2 : 5)} fill={fill} fillOpacity={p === active ? 0.3 : 0.1}
                stroke={p === active || p.item === selected ? '#345979' : 'none'} />
              <circle cx={p.x} cy={p.y} r={p.r} fill={fill}
                stroke={node.familiarity ? '#25834b' : node.type === 'concept' ? '#b9781b' : '#365e80'}
                strokeWidth={0.8} opacity={Math.min(1, p.scale * 0.95)} />
            </g>;
          })}
          {ordered.map(p => labels.has(p.item) && <text key={p.item.node.id}
            {...labels.get(p.item)} textAnchor="middle" dominantBaseline="central"
            className="cursor-grab active:cursor-grabbing" data-node={p.item.node.id}
            onPointerEnter={() => setHover(p.item.node.id)} onPointerLeave={() => setHover(null)}
            fill={p.item.children.length ? '#192e47' : '#374960'}
            fontSize={p.item.children.length ? 13 : 12} fontWeight={p.item.children.length ? 600 : 400}
            stroke="#fffdf8" strokeWidth={3} paintOrder="stroke">{name(p.item)}</text>)}
        </svg>
        {active && active.item !== root && <div className="absolute top-3 left-3 text-sm text-slate-800 pointer-events-none border border-slate-200 bg-white/95 rounded px-2 py-1">
          {name(active.item)} {active.item.node.familiarity}
        </div>}
        <div className="absolute bottom-3 right-3 flex bg-white rounded text-sm shadow">
          <button className="size-9" aria-label="Zoom out" onClick={() => setCamera(c => zoomAt(c, 0.8))}>−</button>
          <button className="size-9" aria-label="Zoom in" onClick={() => setCamera(c => zoomAt(c, 1.25))}>+</button>
          <button className="px-3" onClick={() => { setCamera(initial); setPositions(new Map()); }}>{en ? 'Reset' : '复位'}</button>
        </div>
      </div>
      <p className="text-xs text-slate-500">{en
        ? 'Drag a node to move · Shift + drag a node vertically for depth · Drag background to rotate · Shift + drag background to pan · Scroll to zoom'
        : '拖动节点移动 · Shift + 上下拖动节点调整远近 · 拖动空白处旋转 · Shift + 拖动空白处平移 · 滚轮缩放'}</p>
    </section>
  );
}

function findParent(root: TreeNode, child: TreeNode): TreeNode | null {
  if (root.children.includes(child)) return root;
  for (const item of root.children) {
    const parent = findParent(item, child);
    if (parent) return parent;
  }
  return null;
}
