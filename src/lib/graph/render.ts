import type { BrainLayout, GraphDisplay, GraphMode, Point } from './types';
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
  /** Posições desenhadas (com a respiração) e raio de cada nó. */
  pos: Float32Array;
  radius: Float32Array;
  halos: Map<string, HTMLCanvasElement>;
}

export function createRenderScratch(): RenderScratch {
  return {
    buckets: new Map(),
    activeColors: [],
    labelIndices: [],
    pos: new Float32Array(0),
    radius: new Float32Array(0),
    halos: new Map(),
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
  brain?: BrainLayout;
  /** 0 = sem cérebro (modo Livre), 1 = cheio; anima a transição. */
  brainAlpha?: number;
  /** Pasta cuja região acende sob o mouse. */
  glowFolder?: string | null;
  fastGesture?: boolean;
  scratch?: RenderScratch;
  /** Ponto do meio de cada curva (x, y). */
  ctrl?: Float32Array;
  /** Segundos; 0 desliga a respiração. */
  time?: number;
}

/** Textura de halo pronta por cor: nada de shadowBlur nem filtros por nó. */
function halo(cache: Map<string, HTMLCanvasElement>, color: string): HTMLCanvasElement {
  let sprite = cache.get(color);
  if (sprite) return sprite;
  sprite = document.createElement('canvas');
  sprite.width = sprite.height = 64;
  const g = sprite.getContext('2d')!;
  g.fillStyle = color;
  g.fillRect(0, 0, 64, 64);
  const fade = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  fade.addColorStop(0, 'rgba(0,0,0,0.55)');
  fade.addColorStop(0.35, 'rgba(0,0,0,0.22)');
  fade.addColorStop(1, 'rgba(0,0,0,0)');
  g.globalCompositeOperation = 'destination-in';
  g.fillStyle = fade;
  g.fillRect(0, 0, 64, 64);
  cache.set(color, sprite);
  return sprite;
}

/** Espessura por tensão: frouxa, normal, esticada. */
const WIDTHS = [1.25, 1, 0.65];

/** Partículas somem conforme surgem notas reais. */
export function particleCount(notes: number, available: number): number {
  return Math.round(available * Math.max(0, 1 - notes / 150));
}

function trace(ctx: CanvasRenderingContext2D, points: Point[]): void {
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
}

function drawBrain(
  ctx: CanvasRenderingContext2D,
  brain: BrainLayout,
  nodes: SimNode[],
  colors: Colors,
  o: { alpha: number; px: number; time: number; glow: string | null; halos: Map<string, HTMLCanvasElement> },
): void {
  ctx.save();

  // Partículas decorativas (não são notas e não respondem a toque).
  const particles = particleCount(nodes.length, brain.particles.length);
  if (particles) {
    const step = brain.particles.length / particles;
    ctx.fillStyle = colors.node;
    for (let group = 0; group < 3; group++) {
      const twinkle = o.time ? 0.06 * Math.sin(o.time * 0.6 + group * 2.1) : 0;
      ctx.globalAlpha = (0.2 + twinkle) * o.alpha;
      ctx.beginPath();
      for (let i = group; i < particles; i += 3) {
        const p = brain.particles[Math.floor(i * step)];
        const r = Math.max(5, 1.3 * o.px) * (1 + 0.3 * group);
        ctx.moveTo(p.x + r, p.y);
        ctx.arc(p.x, p.y, r, 0, TWO_PI);
      }
      ctx.fill();
    }
  }

  // Região da pasta sob o mouse.
  if (o.glow !== null) {
    const sprite = halo(o.halos, colors.blue);
    let cx = 0;
    let cy = 0;
    let count = 0;
    ctx.save();
    ctx.beginPath();
    trace(ctx, brain.outline);
    ctx.clip();
    const members = nodes.filter((n) => n.folder === o.glow);
    ctx.globalAlpha = Math.max(0.035, Math.min(0.3, 3 / members.length)) * o.alpha;
    for (const n of members) {
      ctx.drawImage(sprite, n.tx - 170, n.ty - 170, 340, 340);
      cx += n.tx;
      cy += n.ty;
      count++;
    }
    ctx.restore();
    if (count) {
      ctx.globalAlpha = 0.75 * o.alpha;
      ctx.fillStyle = colors.blue;
      ctx.font = `${13 * o.px}px ${colors.mono}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(o.glow || 'raiz', cx / count, cy / count - 34 * o.px);
    }
  }

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = colors.muted;

  ctx.lineWidth = o.px;
  ctx.globalAlpha = 0.2 * o.alpha;
  ctx.beginPath();
  for (const line of brain.sulci) trace(ctx, line);
  ctx.stroke();

  ctx.globalAlpha = 0.3 * o.alpha;
  ctx.beginPath();
  for (const line of brain.striations) trace(ctx, line);
  ctx.stroke();

  ctx.lineWidth = 1.4 * o.px;
  ctx.globalAlpha = 0.55 * o.alpha;
  ctx.beginPath();
  trace(ctx, brain.outline);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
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
  const brain = options.brain;
  const brainAlpha = options.brainAlpha ?? (mode === 'brain' ? 1 : 0);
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

  // 0) Cérebro ao fundo: partículas, região acesa, sulcos e contorno.
  if (brain && brainAlpha > 0.01) {
    drawBrain(ctx, brain, nodes, colors, {
      alpha: brainAlpha,
      px: invScale,
      time: options.time ?? 0,
      glow: fastGesture ? null : options.glowFolder ?? null,
      halos: scratch.halos,
    });
  }

  // Posições desenhadas: em repouso, uma respiração quase imperceptível.
  const count = nodes.length;
  if (scratch.radius.length < count) {
    scratch.pos = new Float32Array(count * 2);
    scratch.radius = new Float32Array(count);
  }
  const pos = scratch.pos;
  const radius = scratch.radius;
  const sizeMul = Math.max(0.25, display.nodeSize);
  const screenMin = Math.max(2.4, count < 100 ? 4.5 : 1.8) * invScale;
  const time = options.time ?? 0;
  const amplitude = time ? 1.3 * invScale : 0;
  for (let i = 0; i < count; i++) {
    const n = nodes[i];
    pos[i * 2] = n.x + amplitude * Math.sin(time * 0.9 + i * 1.7);
    pos[i * 2 + 1] = n.y + amplitude * Math.cos(time * 0.7 + i * 2.3);
    radius[i] = Math.max(screenMin, n.r * 0.6) * sizeMul;
  }

  // 1) Links curvos, em lotes por espessura.
  const linkPad = 80 * invScale;
  const cullMinX = minX - linkPad;
  const cullMaxX = maxX + linkPad;
  const cullMinY = minY - linkPad;
  const cullMaxY = maxY + linkPad;
  const ctrl = options.ctrl;
  const linkCount = linkA.length;
  const lineWidth = Math.max(0.5, display.linkWidth) * invScale;
  const brightness = Math.max(0, display.brightness);
  // Só atenua os links quando há muitos, para não virar uma mancha.
  const dense = scale < 0.4 && linkCount > 300;
  const restSq = (150 * display.linkDistance) ** 2;

  const curve = (i: number) => {
    const ia = linkA[i];
    const ib = linkB[i];
    const ax = pos[ia * 2];
    const ay = pos[ia * 2 + 1];
    const bx = pos[ib * 2];
    const by = pos[ib * 2 + 1];
    ctx.moveTo(ax, ay);
    if (ctrl && ctrl.length > i * 2 + 1) {
      // A curva passa pelo ponto do meio simulado.
      const na = nodes[ia];
      const nb = nodes[ib];
      ctx.quadraticCurveTo(
        2 * ctrl[i * 2] - (na.x + nb.x) / 2,
        2 * ctrl[i * 2 + 1] - (na.y + nb.y) / 2,
        bx,
        by,
      );
    } else {
      ctx.lineTo(bx, by);
    }
  };

  ctx.lineCap = 'round';
  ctx.strokeStyle = colors.edge;
  ctx.globalAlpha = Math.min(1, (dense ? 0.3 : 0.85) * (0.4 + 0.6 * brightness));
  for (let tension = 0; tension < WIDTHS.length; tension++) {
    ctx.lineWidth = lineWidth * WIDTHS[tension];
    ctx.beginPath();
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
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const rest = mode === 'brain' ? (b.tx - a.tx) ** 2 + (b.ty - a.ty) ** 2 : restSq;
      const ratio = (dx * dx + dy * dy) / (rest || 1);
      if ((ratio < 0.75 ? 0 : ratio > 1.3 ? 2 : 1) === tension) curve(i);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Destaca em azul os links ligados à nota selecionada.
  if (selectedIndex >= 0 && selectedIndex < count) {
    ctx.strokeStyle = colors.blue;
    ctx.lineWidth = lineWidth * 1.45;
    ctx.beginPath();
    for (let i = 0; i < linkCount; i++) {
      if (linkA[i] === selectedIndex || linkB[i] === selectedIndex) curve(i);
    }
    ctx.stroke();
  }

  // 2) Halos e nós em lote por cor.
  const selectedRadius =
    selectedIndex >= 0 && selectedIndex < count ? Math.max(radius[selectedIndex] * 1.35, 6.5 * sizeMul) : 0;
  const nodePad = 40 * invScale + 30;

  const { buckets, activeColors, labelIndices } = scratch;
  for (let i = 0; i < activeColors.length; i++) {
    const arr = buckets.get(activeColors[i]);
    if (arr) arr.length = 0;
  }
  activeColors.length = 0;
  labelIndices.length = 0;

  const drawLabels = !fastGesture && (scale >= display.labelZoom || nodes.length < 100);

  for (let i = 0; i < count; i++) {
    const n = nodes[i];
    if (n.x < minX - nodePad || n.x > maxX + nodePad || n.y < minY - nodePad || n.y > maxY + nodePad) {
      continue;
    }
    if (drawLabels && i !== selectedIndex && labelIndices.length < MAX_LABELS) {
      labelIndices.push(i);
    }
    if (i === selectedIndex) continue;

    const color = n.color || colors.node;
    let bucket = buckets.get(color);
    if (!bucket) {
      bucket = [];
      buckets.set(color, bucket);
    }
    if (bucket.length === 0) activeColors.push(color);
    bucket.push(i);
  }

  for (let c = 0; c < activeColors.length; c++) {
    const color = activeColors[c];
    const bucket = buckets.get(color)!;
    if (brightness > 0 && !fastGesture) {
      const sprite = halo(scratch.halos, color);
      ctx.globalAlpha = Math.min(1, 0.7 * brightness);
      for (let j = 0; j < bucket.length; j++) {
        const i = bucket[j];
        const size = radius[i] * 6;
        ctx.drawImage(sprite, pos[i * 2] - size / 2, pos[i * 2 + 1] - size / 2, size, size);
      }
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let j = 0; j < bucket.length; j++) {
      const i = bucket[j];
      ctx.moveTo(pos[i * 2] + radius[i], pos[i * 2 + 1]);
      ctx.arc(pos[i * 2], pos[i * 2 + 1], radius[i], 0, TWO_PI);
    }
    ctx.fill();
  }

  // Nó selecionado sempre por cima.
  if (selectedRadius) {
    const x = pos[selectedIndex * 2];
    const y = pos[selectedIndex * 2 + 1];
    if (brightness > 0) {
      const size = selectedRadius * 7;
      ctx.globalAlpha = Math.min(1, brightness);
      ctx.drawImage(halo(scratch.halos, colors.blue), x - size / 2, y - size / 2, size, size);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = colors.blue;
    ctx.beginPath();
    ctx.arc(x, y, selectedRadius, 0, TWO_PI);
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

    // Sem sobreposição: as notas mais ligadas têm prioridade; o resto aparece com o zoom.
    const taken: number[] = [];
    const height = fontSize * 1.2;
    labelIndices.sort((a, b) => nodes[b].r - nodes[a].r);
    for (let i = 0; i < labelIndices.length; i++) {
      const k = labelIndices[i];
      const x = pos[k * 2];
      const y = pos[k * 2 + 1] + radius[k] + gap;
      const half = Math.min(maxWidth, ctx.measureText(nodes[k].title).width) / 2;
      let free = true;
      for (let j = 0; j < taken.length; j += 3) {
        if (Math.abs(y - taken[j + 1]) < height && Math.abs(x - taken[j]) < half + taken[j + 2]) {
          free = false;
          break;
        }
      }
      if (!free) continue;
      taken.push(x, y, half);
      ctx.fillText(nodes[k].title, x, y, maxWidth);
    }

    if (selectedIndex >= 0 && selectedIndex < nodes.length) {
      ctx.fillStyle = colors.blue;
      ctx.fillText(nodes[selectedIndex].title, pos[selectedIndex * 2], pos[selectedIndex * 2 + 1] + selectedRadius + gap, maxWidth);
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
