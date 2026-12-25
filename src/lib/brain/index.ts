import type { BrainLayout, NoteNode, Point } from '../graph/types';

/**
 * Silhueta lateral do cérebro (frente à esquerda, y para baixo): cérebro com giros,
 * cerebelo, tronco fino e lobo temporal. As primeiras curvas formam a cúpula ondulada.
 */
const RAW_CONTROL_POINTS: Point[] = [
  // Cúpula: frontal, parietal e occipital
  [-90, 21], [-100, 1], [-97, -24], [-85, -45], [-65, -61], [-40, -71], [-12, -76],
  [18, -75], [47, -68], [71, -55], [89, -36], [99, -14], [100, 7], [91, 21], [76, 26],
  // Cerebelo
  [73, 35], [72, 45], [63, 57], [48, 63], [34, 60], [24, 53],
  // Tronco encefálico
  [20, 62], [18, 80], [13, 89], [7, 87], [8, 68], [4, 51],
  // Lobo temporal
  [-10, 47], [-28, 49], [-48, 46], [-63, 37], [-70, 26], [-68, 18],
  // Base do frontal
  [-78, 22],
].map(([x, y]) => ({ x, y }));

/** Até este ponto de controle o contorno ganha as dobras (giros). */
const GYRI_CONTROLS = 14;
const GYRUS_LENGTH = 19;
const GYRUS_DEPTH = 3.4;

const RAW_SULCI: number[][][] = [
  [[-68,17], [-52,13], [-34,10], [-14,3], [6,0], [24,-10], [36,-22]],
  [[8,-73], [2,-60], [-8,-50], [-2,-38], [-12,-24], [-12,-10], [-18,-2]],
  [[60,-58], [64,-46], [60,-36], [72,-28], [74,-16]],
  [[-58,30], [-42,24], [-26,29], [-8,21], [10,23], [26,13], [42,9]],
  [[-40,39], [-22,37], [-10,40], [6,34]],
  [[-90,-12], [-76,-16], [-68,-28], [-52,-28], [-42,-40], [-26,-40]],
  [[-78,-42], [-66,-44], [-58,-55], [-42,-55], [-34,-64]],
  [[-86,6], [-70,0], [-60,-9], [-46,-6], [-34,-16], [-22,-20]],
  [[24,-68], [22,-56], [34,-48], [30,-36], [42,-28], [54,-32]],
  [[42,-62], [46,-50], [58,-46]],
  [[58,-8], [72,-4], [80,6], [92,2]],
  [[48,6], [58,14], [74,14]],
  [[22,50], [28,37], [42,30], [58,29], [76,26]],
];

const RAW_STRIATIONS: number[][][] = [
  [[28,42], [46,36], [70,33]],
  [[25,49], [46,44], [72,40]],
  [[31,55], [50,51], [71,47]],
  [[40,60], [54,58], [66,53]],
];

const SAMPLES_PER_SEGMENT = 8;
const TARGET_WIDTH = 2000;

/** Interpola um ponto em uma curva Catmull-Rom fechada. */
function catmullRomPoint(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    y:
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
  };
}

/** Ondula a cúpula para fora e para dentro, formando os giros. */
function addGyri(raw: Point[]): Point[] {
  const end = GYRI_CONTROLS * SAMPLES_PER_SEGMENT;
  let total = 0;
  for (let i = 1; i <= end; i++) total += Math.hypot(raw[i].x - raw[i - 1].x, raw[i].y - raw[i - 1].y);
  const count = Math.round(total / GYRUS_LENGTH);

  let travelled = 0;
  return raw.map((p, i) => {
    if (i === 0 || i >= end) return p;
    travelled += Math.hypot(p.x - raw[i - 1].x, p.y - raw[i - 1].y);
    const next = raw[i + 1];
    const prev = raw[i - 1];
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const len = Math.hypot(tx, ty) || 1;
    const bump = GYRUS_DEPTH * (Math.abs(Math.sin((travelled / total) * count * Math.PI)) - 0.7);
    return { x: p.x + (ty / len) * bump, y: p.y - (tx / len) * bump };
  });
}

/** Curva aberta suave que passa por todos os pontos. */
function smooth(points: Point[]): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    for (let s = 0; s < 6; s++) out.push(catmullRomPoint(p0, points[i], points[i + 1], p3, s / 6));
  }
  out.push(points[points.length - 1]);
  return out;
}

function buildShape() {
  const n = RAW_CONTROL_POINTS.length;
  let raw: Point[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = RAW_CONTROL_POINTS[(i - 1 + n) % n];
    const p1 = RAW_CONTROL_POINTS[i];
    const p2 = RAW_CONTROL_POINTS[(i + 1) % n];
    const p3 = RAW_CONTROL_POINTS[(i + 2) % n];
    for (let s = 0; s < SAMPLES_PER_SEGMENT; s++) {
      raw.push(catmullRomPoint(p0, p1, p2, p3, s / SAMPLES_PER_SEGMENT));
    }
  }
  raw = addGyri(raw);

  const { minX, maxX, minY, maxY } = computeBounds(raw);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const scale = TARGET_WIDTH / (maxX - minX);
  const place = (p: Point): Point => ({ x: (p.x - cx) * scale, y: (p.y - cy) * scale });
  const lines = (source: number[][][]) => source.map((l) => smooth(l.map(([x, y]) => ({ x, y }))).map(place));

  const outline = raw.map(place);
  // Fecha explicitamente o contorno.
  outline.push({ x: outline[0].x, y: outline[0].y });
  return { outline, sulci: lines(RAW_SULCI), striations: lines(RAW_STRIATIONS) };
}

function computeBounds(points: Point[]) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY };
}

const SHAPE = buildShape();
const OUTLINE: Point[] = SHAPE.outline;
const BOUNDS = computeBounds(OUTLINE);

/** Teste ponto-em-polígono por ray casting. */
export function isPointInOutline(p: Point, polygon: Point[] = OUTLINE): boolean {
  let inside = false;
  const count = polygon.length;
  for (let i = 0, j = count - 1; i < count; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersects = yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function minDistanceToOutline(p: Point, polygon: Point[]): number {
  let minDistSq = Infinity;
  for (let i = 0; i < polygon.length - 1; i++) {
    const a = polygon[i];
    const b = polygon[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    let t = lenSq === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const px = a.x + t * dx;
    const py = a.y + t * dy;
    const ex = p.x - px;
    const ey = p.y - py;
    const dSq = ex * ex + ey * ey;
    if (dSq < minDistSq) minDistSq = dSq;
  }
  return Math.sqrt(minDistSq);
}

/** PRNG determinístico Mulberry32. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function polygonArea(polygon: Point[]): number {
  let sum = 0;
  for (let i = 0; i < polygon.length - 1; i++) {
    sum += polygon[i].x * polygon[i + 1].y - polygon[i + 1].x * polygon[i].y;
  }
  return Math.abs(sum) / 2;
}

const OUTLINE_AREA = polygonArea(OUTLINE);

/**
 * Gera exatamente `count` pontos bem distribuídos que preenchem toda a silhueta,
 * usando uma grade hexagonal com pequeno ruído determinístico.
 */
function sampleInteriorPoints(count: number): Point[] {
  if (count <= 0) return [];
  if (count === 1) return [{ x: 0, y: -60 }];

  const rng = mulberry32(0x4f70656e); // "Open"
  const margin = count >= 50 ? 28 : 45;

  const generateWithStep = (step: number): Point[] => {
    const pts: Point[] = [];
    const rowHeight = step * 0.8660254037844386; // sqrt(3) / 2
    const jitter = step * 0.22;
    let row = 0;

    for (let y = BOUNDS.minY + margin; y <= BOUNDS.maxY - margin; y += rowHeight) {
      const offsetX = (row & 1) === 1 ? step * 0.5 : 0;
      for (let x = BOUNDS.minX + margin + offsetX; x <= BOUNDS.maxX - margin; x += step) {
        const cand: Point = {
          x: x + (rng() - 0.5) * jitter,
          y: y + (rng() - 0.5) * jitter,
        };
        if (isPointInOutline(cand, OUTLINE) && minDistanceToOutline(cand, OUTLINE) >= margin) {
          pts.push(cand);
        }
      }
      row++;
    }
    return pts;
  };

  // Estimativa inicial baseada na área útil da silhueta.
  let high = Math.sqrt(OUTLINE_AREA / Math.max(1, count)) * 1.45;
  let low = high * 0.35;
  let best: Point[] = [];

  for (let iter = 0; iter < 12; iter++) {
    const mid = (low + high) / 2;
    const pts = generateWithStep(mid);
    if (pts.length >= count) {
      best = pts;
      low = mid;
    } else {
      high = mid;
    }
  }

  if (best.length < count) {
    best = generateWithStep(low * 0.7);
  }

  if (best.length === count) return best;

  // Subamostragem uniforme determinística para manter cobertura de ponta a ponta.
  const selected: Point[] = [];
  for (let i = 0; i < count; i++) {
    const idx = Math.min(best.length - 1, Math.floor((i * best.length) / count));
    selected.push(best[idx]);
  }
  return selected;
}

/**
 * Âncoras anatômicas dentro da silhueta (coordenadas aproximadas no mundo de largura 2000).
 * Ordem: frontal, parietal, occipital, temporal, cerebelo, centro/límbico.
 */
const ANATOMICAL_ANCHORS: Point[] = [
  { x: -620, y: -230 }, // lobo frontal
  { x: 180, y: -520 }, // lobo parietal (topo)
  { x: 720, y: -130 }, // lobo occipital (atrás)
  { x: -330, y: 250 }, // lobo temporal (inferior esquerda)
  { x: 460, y: 380 }, // cerebelo
  { x: 0, y: -160 }, // região central
];

function distSq(a: Point, b: Point): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

/** Escolhe `k` âncoras bem espalhadas entre os pontos interiores. */
function pickAnchors(k: number, points: Point[]): Point[] {
  if (k <= ANATOMICAL_ANCHORS.length) {
    return ANATOMICAL_ANCHORS.slice(0, k).map((p) => ({ x: p.x, y: p.y }));
  }

  const anchors: Point[] = [];
  const used = new Set<number>();

  // Começa pelo ponto mais à esquerda (polo frontal) para determinismo total.
  let firstIdx = 0;
  for (let i = 1; i < points.length; i++) {
    if (points[i].x < points[firstIdx].x) firstIdx = i;
  }
  anchors.push(points[firstIdx]);
  used.add(firstIdx);

  // Farthest-point sampling para cobrir toda a silhueta.
  while (anchors.length < k && anchors.length < points.length) {
    let bestIdx = -1;
    let bestMinDist = -1;
    for (let i = 0; i < points.length; i++) {
      if (used.has(i)) continue;
      let minD = Infinity;
      for (const a of anchors) {
        const d = distSq(points[i], a);
        if (d < minD) minD = d;
      }
      if (minD > bestMinDist) {
        bestMinDist = minD;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) break;
    used.add(bestIdx);
    anchors.push(points[bestIdx]);
  }

  return anchors;
}

/**
 * Particiona `points` em `k` regiões contíguas respeitando a capacidade exata de cada pasta.
 */
function partitionPointsByFolder(
  points: Point[],
  capacities: number[],
): number[][] {
  const k = capacities.length;
  const anchors = pickAnchors(k, points);
  const assignments = new Int32Array(points.length).fill(-1);

  const assignWithAnchors = (centers: Point[]) => {
    const remaining = capacities.slice();
    assignments.fill(-1);

    // Pares ordenados por distância garantem regiões compactas e equilibradas.
    const order = Array.from({ length: points.length }, (_, i) => i);
    const pointScores = order.map((idx) => {
      const p = points[idx];
      let d1 = Infinity;
      let d2 = Infinity;
      for (let f = 0; f < k; f++) {
        const d = Math.sqrt(distSq(p, centers[f]));
        if (d < d1) {
          d2 = d1;
          d1 = d;
        } else if (d < d2) {
          d2 = d;
        }
      }
      // Maior diferença entre 2ª e 1ª distância vai primeiro (mais certeza de região).
      return { idx, regret: k > 1 ? d2 - d1 : 0, d1 };
    });

    pointScores.sort((a, b) => b.regret - a.regret || a.d1 - b.d1 || a.idx - b.idx);

    for (const item of pointScores) {
      const p = points[item.idx];
      let bestFolder = -1;
      let bestDist = Infinity;
      for (let f = 0; f < k; f++) {
        if (remaining[f] <= 0) continue;
        const d = distSq(p, centers[f]);
        if (d < bestDist) {
          bestDist = d;
          bestFolder = f;
        }
      }
      assignments[item.idx] = bestFolder;
      remaining[bestFolder]--;
    }
  };

  assignWithAnchors(anchors);

  // Poucas iterações de refino tipo k-means mantêm as regiões orgânicas e bem encaixadas.
  for (let iter = 0; iter < 4; iter++) {
    const nextCenters = anchors.map(() => ({ x: 0, y: 0 }));
    const counts = new Int32Array(k);

    for (let i = 0; i < points.length; i++) {
      const f = assignments[i];
      nextCenters[f].x += points[i].x;
      nextCenters[f].y += points[i].y;
      counts[f]++;
    }
    for (let f = 0; f < k; f++) {
      if (counts[f] > 0) {
        nextCenters[f].x /= counts[f];
        nextCenters[f].y /= counts[f];
      } else {
        nextCenters[f] = anchors[f];
      }
    }
    assignWithAnchors(nextCenters);
  }

  const groups: number[][] = Array.from({ length: k }, () => []);
  for (let i = 0; i < points.length; i++) {
    groups[assignments[i]].push(i);
  }
  return groups;
}

function computeTargets(nodes: NoteNode[]): Map<string, Point> {
  const result = new Map<string, Point>();
  if (nodes.length === 0) return result;

  // Agrupa e ordena deterministicamente (independente da ordem de entrada).
  const byFolder = new Map<string, NoteNode[]>();
  for (const node of nodes) {
    let list = byFolder.get(node.folder);
    if (!list) {
      list = [];
      byFolder.set(node.folder, list);
    }
    list.push(node);
  }

  const folders = Array.from(byFolder.keys()).sort((a, b) => a.localeCompare(b));
  const capacities = folders.map((f) => {
    const list = byFolder.get(f)!;
    list.sort((a, b) => a.id.localeCompare(b.id));
    return list.length;
  });

  const points = sampleInteriorPoints(nodes.length);
  const groups = partitionPointsByFolder(points, capacities);

  for (let f = 0; f < folders.length; f++) {
    const list = byFolder.get(folders[f])!;
    const indices = groups[f];
    // Ordena pontos da região por proximidade ao centroide para alocação estável.
    let cx = 0;
    let cy = 0;
    for (const idx of indices) {
      cx += points[idx].x;
      cy += points[idx].y;
    }
    cx /= Math.max(1, indices.length);
    cy /= Math.max(1, indices.length);
    indices.sort((a, b) => {
      const da = distSq(points[a], { x: cx, y: cy });
      const db = distSq(points[b], { x: cx, y: cy });
      return da - db || a - b;
    });

    for (let i = 0; i < list.length; i++) {
      const p = points[indices[i]];
      result.set(list[i].id, { x: p.x, y: p.y });
    }
  }

  return result;
}

export const brainLayout: BrainLayout = {
  outline: OUTLINE,
  sulci: SHAPE.sulci,
  striations: SHAPE.striations,
  particles: sampleInteriorPoints(450),
  targets: computeTargets,
};
