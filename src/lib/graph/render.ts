import type { GraphDisplay, GraphMode, Point } from './types';
import { DEFAULT_DISPLAY, type SimNode } from './simulation';

export interface Viewport {
  x: number;
  y: number;
  scale: number;
}

export interface Colors {
  bg: string;
  fg: string;
  node: string;
  green: string;
  blue: string;
  red: string;
  muted: string;
  edge: string;
  mono: string;
}

/** Estado reutilizável entre quadros para evitar alocações de Maps/arrays. */
export interface RenderScratch {
  buckets: Map<string, number[]>;
  activeColors: string[];
  labelIndices: number[];
}

export function createRenderScratch(): RenderScratch {
  return {
    buckets: new Map(),
    activeColors: [],
    labelIndices: [],
  };
}

const TWO_PI = Math.PI * 2;
const MAX_LABELS = 180;

export function readColors(): Colors {
  const s = getComputedStyle(document.documentElement);
  return {
    bg: s.getPropertyValue('--bg').trim() || '#000000',
    fg: s.getPropertyValue('--fg').trim() || '#E6E6E6',
    node: s.getPropertyValue('--node').trim() || '#8A939E',
    green: s.getPropertyValue('--green').trim() || '#39FF88',
    blue: s.getPropertyValue('--blue').trim() || '#5CE1FF',
    red: s.getPropertyValue('--red').trim() || '#FF3B5C',
    muted: s.getPropertyValue('--muted').trim() || '#7A8288',
    edge: s.getPropertyValue('--edge').trim() || 'rgba(230,230,230,0.22)',
    mono: s.getPropertyValue('--font-mono').trim() || 'ui-monospace, monospace',
  };
}

export interface DrawOptions {
  selectedIndex?: number;
  display?: GraphDisplay;
  mode?: GraphMode;
  outline?: Point[];
  fastGesture?: boolean;
  scratch?: RenderScratch;
}

export function drawGraph(
  ctx: CanvasRenderingContext2D,
  nodes: SimNode[],
  linkA: Int32Array,
  linkB: Int32Array,
  view: Viewport,
  w: number,
  h: number,
  colors: Colors,
  options: DrawOptions = {},
): void {
  const selectedIndex = options.selectedIndex ?? -1;
  const display = options.display ?? DEFAULT_DISPLAY;
  const mode = options.mode ?? 'brain';
  const outline = options.outline;
  const fastGesture = options.fastGesture ?? false;
  const scratch = options.scratch ?? createRenderScratch();

  // Fundo opaco (combinado com context alpha: false acelera muito no iOS Safari).
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, w, h);

  const scale = view.scale;
  const invScale = 1 / scale;
  const minX = (-w / 2 - view.x) * invScale;
  const maxX = (w / 2 - view.x) * invScale;
  const minY = (-h / 2 - view.y) * invScale;
  const maxY = (h / 2 - view.y) * invScale;

  ctx.save();
  ctx.translate(w / 2 + view.x, h / 2 + view.y);
  ctx.scale(scale, scale);

  // 0) Contorno discreto do cérebro no modo Cérebro (mantém a silhueta clara com poucas notas).
  if (mode === 'brain' && outline && outline.length > 2) {
    ctx.strokeStyle = colors.muted;
    ctx.lineWidth = invScale;
    ctx.globalAlpha = fastGesture ? 0.14 : nodes.length < 100 ? 0.34 : 0.2;
    ctx.beginPath();
    ctx.moveTo(outline[0].x, outline[0].y);
    for (let i = 1; i < outline.length; i++) {
      ctx.lineTo(outline[i].x, outline[i].y);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // 1) Arestas em lote único (com descarte rápido do que está fora da tela).
  const linkPad = 60 * invScale;
  const cullMinX = minX - linkPad;
  const cullMaxX = maxX + linkPad;
  const cullMinY = minY - linkPad;
  const cullMaxY = maxY + linkPad;

  const lineWidth = Math.max(0.5, display.linkWidth) * invScale;
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = colors.edge;
  // Só atenua os links quando há muitos, para não virar uma mancha.
  const dense = scale < 0.4 && linkA.length > 300;
  ctx.globalAlpha = fastGesture ? (dense ? 0.2 : 0.65) : dense ? 0.3 : 1;

  ctx.beginPath();
  const linkCount = linkA.length;
  for (let i = 0; i < linkCount; i++) {
    const a = nodes[linkA[i]];
    const b = nodes[linkB[i]];
    if (
      (a.x < cullMinX && b.x < cullMinX) ||
      (a.x > cullMaxX && b.x > cullMaxX) ||
      (a.y < cullMinY && b.y < cullMinY) ||
      (a.y > cullMaxY && b.y > cullMaxY)
    ) {
      continue;
    }
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Destaca em azul os links ligados à nota selecionada.
  if (selectedIndex >= 0 && selectedIndex < nodes.length) {
    ctx.strokeStyle = colors.blue;
    ctx.lineWidth = lineWidth * 1.45;
    ctx.beginPath();
    for (let i = 0; i < linkCount; i++) {
      const ia = linkA[i];
      const ib = linkB[i];
      if (ia !== selectedIndex && ib !== selectedIndex) continue;
      const a = nodes[ia];
      const b = nodes[ib];
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
  }

  // 2) Nós em lote por cor (pouquíssimas chamadas fill() mesmo com 1000 notas).
  const sizeMul = Math.max(0.25, display.nodeSize);
  const baseRadius = Math.max(2.6, (nodes.length < 100 ? 4.5 : 1.8) * invScale) * sizeMul;
  const selectedRadius = Math.max(6.5, 7 * invScale) * sizeMul;
  const nodePad = selectedRadius + 16 * invScale;

  const { buckets, activeColors, labelIndices } = scratch;
  for (let i = 0; i < activeColors.length; i++) {
    const arr = buckets.get(activeColors[i]);
    if (arr) arr.length = 0;
  }
  activeColors.length = 0;
  labelIndices.length = 0;

  const drawLabels = !fastGesture && (scale >= display.labelZoom || nodes.length < 100);
  const defaultColor = colors.node;

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (
      n.x < minX - nodePad ||
      n.x > maxX + nodePad ||
      n.y < minY - nodePad ||
      n.y > maxY + nodePad
    ) {
      continue;
    }

    if (drawLabels && i !== selectedIndex && labelIndices.length < MAX_LABELS) {
      labelIndices.push(i);
    }

    if (i === selectedIndex) continue;

    const color = n.color || defaultColor;
    let bucket = buckets.get(color);
    if (!bucket) {
      bucket = [];
      buckets.set(color, bucket);
    }
    if (bucket.length === 0) {
      activeColors.push(color);
    }
    bucket.push(i);
  }

  for (let c = 0; c < activeColors.length; c++) {
    const color = activeColors[c];
    const bucket = buckets.get(color)!;
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let j = 0; j < bucket.length; j++) {
      const n = nodes[bucket[j]];
      ctx.moveTo(n.x + baseRadius, n.y);
      ctx.arc(n.x, n.y, baseRadius, 0, TWO_PI);
    }
    ctx.fill();
  }

  // Nó selecionado sempre por cima.
  if (selectedIndex >= 0 && selectedIndex < nodes.length) {
    const sel = nodes[selectedIndex];
    ctx.fillStyle = colors.blue;
    ctx.beginPath();
    ctx.moveTo(sel.x + selectedRadius, sel.y);
    ctx.arc(sel.x, sel.y, selectedRadius, 0, TWO_PI);
    ctx.fill();
  }

  // 3) Rótulos abaixo do ponto a partir de display.labelZoom (suprimidos durante gestos rápidos).
  if (drawLabels) {
    const fontSize = 11.5 * invScale;
    const gap = 4 * invScale;
    const maxWidth = 180 * invScale;
    ctx.fillStyle = colors.fg;
    ctx.font = `${fontSize}px ${colors.mono}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    for (let i = 0; i < labelIndices.length; i++) {
      const n = nodes[labelIndices[i]];
      ctx.fillText(n.title, n.x, n.y + baseRadius + gap, maxWidth);
    }

    if (selectedIndex >= 0 && selectedIndex < nodes.length) {
      const sel = nodes[selectedIndex];
      ctx.fillStyle = colors.blue;
      ctx.fillText(sel.title, sel.x, sel.y + selectedRadius + gap, maxWidth);
    }
  }

  ctx.restore();
}

export function screenToWorld(p: Point, v: Viewport, w: number, h: number): Point {
  return {
    x: (p.x - w / 2 - v.x) / v.scale,
    y: (p.y - h / 2 - v.y) / v.scale,
  };
}
