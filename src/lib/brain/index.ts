import type { BrainLayout, NoteNode, Point } from '../graph/types';

/**
 * Pontos de controle da silhueta lateral do cérebro (frente à esquerda, y para baixo).
 * Ordem horária a partir do polo frontal (esquerda), subindo pelo lobo frontal,
 * parietal, descendo pelo occipital, entrando na incisura tentorial,
 * contornando o cerebelo, o tronco encefálico, o lobo temporal e voltando ao frontal.
 */
const RAW_CONTROL_POINTS: Point[] = [
  // Polo frontal (frente à esquerda)
  { x: -100, y: 8 },
  { x: -96, y: -22 },
  { x: -80, y: -48 },
  // Lobo frontal superior
  { x: -52, y: -66 },
  { x: -16, y: -74 },
  // Coroa parietal (topo)
  { x: 22, y: -73 },
  { x: 58, y: -62 },
  // Lobo occipital (atrás à direita)
  { x: 86, y: -40 },
  { x: 100, y: -12 },
  { x: 96, y: 14 },
  { x: 76, y: 27 },
  // Incisura entre occipital e cerebelo
  { x: 52, y: 25 },
  // Cerebelo (proeminência inferior direita)
  { x: 64, y: 34 },
  { x: 68, y: 50 },
  { x: 54, y: 63 },
  { x: 34, y: 62 },
  // Base do cerebelo e tronco encefálico
  { x: 20, y: 50 },
  { x: 18, y: 74 },
  { x: 11, y: 82 },
  { x: 1, y: 79 },
  { x: -2, y: 52 },
  // Ponte / entrada sob o lobo temporal
  { x: -12, y: 40 },
  { x: -30, y: 44 },
  // Lobo temporal (barriga inferior à esquerda do centro)
  { x: -54, y: 41 },
  { x: -72, y: 32 },
  // Base orbital (curva sob o lobo frontal)
  { x: -76, y: 23 },
  { x: -92, y: 21 },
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

function buildOutline(controls: Point[], samplesPerSegment: number, targetWidth: number): Point[] {
  const n = controls.length;
  const raw: Point[] = [];

  for (let i = 0; i < n; i++) {
    const p0 = controls[(i - 1 + n) % n];
    const p1 = controls[i];
    const p2 = controls[(i + 1) % n];
    const p3 = controls[(i + 2) % n];
    for (let s = 0; s < samplesPerSegment; s++) {
      raw.push(catmullRomPoint(p0, p1, p2, p3, s / samplesPerSegment));
    }
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of raw) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const scale = targetWidth / (maxX - minX);

  const scaled: Point[] = raw.map((p) => ({
    x: (p.x - cx) * scale,
    y: (p.y - cy) * scale,
  }));

  // Fecha explicitamente o contorno.
  if (scaled.length > 0) {
    scaled.push({ x: scaled[0].x, y: scaled[0].y });
  }
  return scaled;
}

const OUTLINE: Point[] = buildOutline(RAW_CONTROL_POINTS, SAMPLES_PER_SEGMENT, TARGET_WIDTH);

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
  { x: -660, y: -140 }, // lobo frontal
  { x: 40, y: -470 }, // lobo parietal (topo)
  { x: 690, y: -140 }, // lobo occipital (atrás)
  { x: -400, y: 210 }, // lobo temporal (inferior esquerda)
  { x: 470, y: 390 }, // cerebelo / base posterior
  { x: 40, y: -20 }, // região central / límbica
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
  targets: computeTargets,
};
