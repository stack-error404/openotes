import type { GraphData, GraphDisplay, GraphMode, NoteNode, Point } from './types';
import { brainLayout } from '../brain';

export interface SimNode extends NoteNode, Point {
  vx: number;
  vy: number;
  tx: number;
  ty: number;
}

export const DEFAULT_DISPLAY: GraphDisplay = {
  nodeSize: 1,
  linkWidth: 1,
  labelZoom: 0.75,
  centerForce: 1,
  repelForce: 1,
  linkForce: 1,
  linkDistance: 1,
};

const BASE_LINK_DISTANCE = 150;
const REPULSION_RADIUS = 180;
const REPULSION_RADIUS_SQ = REPULSION_RADIUS * REPULSION_RADIUS;

// Hash espacial plano (potência de 2) para evitar alocações por quadro.
const HASH_BITS = 12;
const HASH_SIZE = 1 << HASH_BITS;
const HASH_MASK = HASH_SIZE - 1;

const BASE_DAMPING = 0.82;
const BASE_ALPHA_DECAY = 0.992;
const MIN_ALPHA = 0.002;
const IDLE_SPEED_SQ = 0.0025; // ~0.05 u/frame
const FIXED_DT = 1 / 60;
const MAX_DT = 0.05;
const MAX_SUBSTEPS = 3;

function hashCell(gx: number, gy: number): number {
  return (Math.imul(gx, 73856093) ^ Math.imul(gy, 19349663)) & HASH_MASK;
}

export class GraphSimulation {
  nodes: SimNode[] = [];
  links: GraphData['links'] = [];
  /** Índices planos das pontas de cada link válido (usados pela física e pelo renderizador). */
  linkA = new Int32Array(0);
  linkB = new Int32Array(0);
  mode: GraphMode = 'brain';
  display: GraphDisplay = { ...DEFAULT_DISPLAY };

  private targets = new Map<string, Point>();
  private adjacency: number[][] = [];
  private hop1: number[][] = [];
  private hop2: number[][] = [];
  private index = new Map<string, number>();
  private dragged = -1;
  private alpha = 1;

  // Buffers reutilizados entre quadros (zero alocação em step()).
  private forcesX = new Float32Array(0);
  private forcesY = new Float32Array(0);
  private gridHead = new Int32Array(HASH_SIZE);
  private gridNext = new Int32Array(0);

  setGraph(graph: GraphData, mode: GraphMode = this.mode): void {
    const old = new Map(this.nodes.map((node) => [node.id, node]));
    this.links = graph.links;
    this.targets = brainLayout.targets(graph.nodes);

    const n = graph.nodes.length;
    this.nodes = new Array(n);
    this.index = new Map();

    for (let i = 0; i < n; i++) {
      const node = graph.nodes[i];
      const target = this.targets.get(node.id) ?? {
        x: Math.cos(i) * 500,
        y: Math.sin(i) * 400,
      };
      const previous = old.get(node.id);
      this.nodes[i] = {
        ...node,
        x: previous?.x ?? target.x,
        y: previous?.y ?? target.y,
        vx: previous ? previous.vx : 0,
        vy: previous ? previous.vy : 0,
        tx: target.x,
        ty: target.y,
      };
      this.index.set(node.id, i);
    }

    this.adjacency = Array.from({ length: n }, () => []);
    const validA: number[] = [];
    const validB: number[] = [];

    for (let i = 0; i < graph.links.length; i++) {
      const link = graph.links[i];
      const a = this.index.get(link.source);
      const b = this.index.get(link.target);
      if (a !== undefined && b !== undefined && a !== b) {
        this.adjacency[a].push(b);
        this.adjacency[b].push(a);
        validA.push(a);
        validB.push(b);
      }
    }

    this.linkA = Int32Array.from(validA);
    this.linkB = Int32Array.from(validB);

    // Separa vizinhos de 1º e 2º grau para arrasto elástico macio.
    this.hop1 = new Array(n);
    this.hop2 = new Array(n);
    for (let i = 0; i < n; i++) {
      const first = new Set<number>(this.adjacency[i]);
      first.delete(i);
      this.hop1[i] = Array.from(first);

      const second = new Set<number>();
      for (const j of first) {
        const adj = this.adjacency[j];
        for (let k = 0; k < adj.length; k++) {
          const nb = adj[k];
          if (nb !== i && !first.has(nb)) {
            second.add(nb);
          }
        }
      }
      this.hop2[i] = Array.from(second);
    }

    if (this.forcesX.length !== n) {
      this.forcesX = new Float32Array(n);
      this.forcesY = new Float32Array(n);
      this.gridNext = new Int32Array(n);
    }

    this.mode = mode;
    this.alpha = 1;
  }

  setMode(mode: GraphMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.alpha = 1;
  }

  setDisplay(display: Partial<GraphDisplay>): void {
    const prev = this.display;
    const next: GraphDisplay = { ...prev, ...display };
    const physicsChanged =
      next.centerForce !== prev.centerForce ||
      next.repelForce !== prev.repelForce ||
      next.linkForce !== prev.linkForce ||
      next.linkDistance !== prev.linkDistance;
    this.display = next;
    if (physicsChanged && this.mode === 'free') {
      this.alpha = Math.max(this.alpha, 0.8);
    }
  }

  /** Reinicia a animação de montagem sem alterar nós ou links. */
  replay(): void {
    const n = this.nodes.length;
    if (n === 0) return;

    for (let i = 0; i < n; i++) {
      const node = this.nodes[i];
      if (this.mode === 'brain') {
        // Parte de perto do centro com leve dispersão espiral determinística.
        const angle = i * 2.399963229728653;
        const radius = 60 + Math.sqrt(i / n) * 260;
        node.x = Math.cos(angle) * radius;
        node.y = Math.sin(angle) * radius;
      } else {
        // No modo Livre, contrai e deixa repulsão + links expandirem suavemente.
        node.x *= 0.2;
        node.y *= 0.2;
      }
      node.vx = 0;
      node.vy = 0;
    }
    this.dragged = -1;
    this.alpha = 1;
  }

  getNodeIndex(id: string | null): number {
    if (id === null) return -1;
    return this.index.get(id) ?? -1;
  }

  getAdjacency(index: number): number[] {
    return this.adjacency[index] ?? [];
  }

  wake(minAlpha = 0.6): void {
    if (this.alpha < minAlpha) this.alpha = minAlpha;
  }

  drag(id: string, x: number, y: number): void {
    const index = this.index.get(id);
    if (index === undefined) return;
    this.dragged = index;
    const node = this.nodes[index];
    node.x = x;
    node.y = y;
    node.vx = 0;
    node.vy = 0;
    this.alpha = 1;
  }

  release(): void {
    if (this.dragged !== -1) {
      this.dragged = -1;
      this.alpha = Math.max(this.alpha, 0.85);
    }
  }

  dragNeighbors(id: string, x: number, y: number): void {
    const index = this.index.get(id);
    if (index === undefined) return;
    const root = this.nodes[index];
    const dx = x - root.x;
    const dy = y - root.y;
    root.x = x;
    root.y = y;
    root.vx = 0;
    root.vy = 0;

    // 1º grau acompanha forte como elástico; 2º grau acompanha suave.
    const h1 = this.hop1[index];
    for (let i = 0; i < h1.length; i++) {
      const node = this.nodes[h1[i]];
      node.x += dx * 0.55;
      node.y += dy * 0.55;
      node.vx = node.vx * 0.5 + dx * 0.09;
      node.vy = node.vy * 0.5 + dy * 0.09;
    }

    const h2 = this.hop2[index];
    for (let i = 0; i < h2.length; i++) {
      const node = this.nodes[h2[i]];
      node.x += dx * 0.2;
      node.y += dy * 0.2;
      node.vx = node.vx * 0.65 + dx * 0.04;
      node.vy = node.vy * 0.65 + dy * 0.04;
    }

    this.dragged = index;
    this.alpha = 1;
  }

  /**
   * Avança a simulação de forma independente da taxa de quadros.
   * Retorna `false` quando o sistema já assentou e o rAF pode parar.
   */
  step(dt: number = FIXED_DT): boolean {
    const n = this.nodes.length;
    if (n === 0) return false;
    if (this.alpha < MIN_ALPHA && this.dragged === -1) return false;

    const clampedDt = dt > MAX_DT ? MAX_DT : dt < 0.001 ? 0.001 : dt;
    const totalScale = clampedDt * 60;
    const substeps = totalScale > 1.25 ? Math.min(MAX_SUBSTEPS, Math.ceil(totalScale)) : 1;
    const stepScale = totalScale / substeps;

    let maxSpeedSq = 0;
    for (let s = 0; s < substeps; s++) {
      maxSpeedSq = this.stepOnce(stepScale);
    }

    if (this.dragged === -1 && this.alpha < MIN_ALPHA && maxSpeedSq < IDLE_SPEED_SQ) {
      this.alpha = 0;
      return false;
    }
    return true;
  }

  private stepOnce(scale: number): number {
    const nodes = this.nodes;
    const n = nodes.length;
    const forcesX = this.forcesX;
    const forcesY = this.forcesY;
    const dragged = this.dragged;
    const isBrain = this.mode === 'brain';
    const d = this.display;

    forcesX.fill(0);
    forcesY.fill(0);

    const centerStrength = 0.000025 * Math.max(0, d.centerForce);
    const repelStrength = 0.012 * Math.max(0, d.repelForce);
    const linkStrength = 0.0012 * Math.max(0, d.linkForce);
    const linkDistance = Math.max(10, BASE_LINK_DISTANCE * Math.max(0.1, d.linkDistance));

    if (isBrain) {
      // No modo Cérebro cada nota busca sua coordenada na silhueta.
      for (let i = 0; i < n; i++) {
        if (i === dragged) continue;
        const a = nodes[i];
        forcesX[i] = (a.tx - a.x) * 0.022;
        forcesY[i] = (a.ty - a.y) * 0.022;
      }

      // Efeito elástico enquanto uma ponta está sendo arrastada.
      if (dragged !== -1) {
        const adj = this.adjacency[dragged];
        const root = nodes[dragged];
        for (let k = 0; k < adj.length; k++) {
          const j = adj[k];
          const b = nodes[j];
          const dx = root.x - b.x;
          const dy = root.y - b.y;
          const dist = Math.hypot(dx, dy) || 1;
          const pull = (dist - linkDistance * 0.5) * 0.0055;
          forcesX[j] += (dx / dist) * pull;
          forcesY[j] += (dy / dist) * pull;
        }
      }
    } else {
      // Modo Livre: atração central + repulsão com hash espacial plano (zero alocação).
      for (let i = 0; i < n; i++) {
        if (i === dragged) continue;
        const a = nodes[i];
        forcesX[i] = -a.x * centerStrength;
        forcesY[i] = -a.y * centerStrength;
      }

      if (repelStrength > 0) {
        const gridHead = this.gridHead;
        const gridNext = this.gridNext;
        gridHead.fill(-1);

        const invCell = 1 / REPULSION_RADIUS;
        for (let i = 0; i < n; i++) {
          const a = nodes[i];
          const h = hashCell(Math.floor(a.x * invCell), Math.floor(a.y * invCell));
          gridNext[i] = gridHead[h];
          gridHead[h] = i;
        }

        for (let i = 0; i < n; i++) {
          if (i === dragged) continue;
          const a = nodes[i];
          const gx = Math.floor(a.x * invCell);
          const gy = Math.floor(a.y * invCell);
          let fx = forcesX[i];
          let fy = forcesY[i];

          for (let ox = -1; ox <= 1; ox++) {
            for (let oy = -1; oy <= 1; oy++) {
              let j = gridHead[hashCell(gx + ox, gy + oy)];
              while (j !== -1) {
                if (j !== i) {
                  const b = nodes[j];
                  const dx = a.x - b.x;
                  const dy = a.y - b.y;
                  const d2 = dx * dx + dy * dy;
                  if (d2 > 1 && d2 < REPULSION_RADIUS_SQ) {
                    const dist = Math.sqrt(d2);
                    const force = ((REPULSION_RADIUS - dist) * repelStrength) / dist;
                    fx += dx * force;
                    fy += dy * force;
                  }
                }
                j = gridNext[j];
              }
            }
          }

          forcesX[i] = fx;
          forcesY[i] = fy;
        }
      }

      // Molas dos links em um único passo linear sobre Int32Array.
      if (linkStrength > 0) {
        const linkA = this.linkA;
        const linkB = this.linkB;
        for (let i = 0; i < linkA.length; i++) {
          const ia = linkA[i];
          const ib = linkB[i];
          const a = nodes[ia];
          const b = nodes[ib];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy) || 1;
          const force = (dist - linkDistance) * linkStrength;
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          if (ia !== dragged) {
            forcesX[ia] += fx;
            forcesY[ia] += fy;
          }
          if (ib !== dragged) {
            forcesX[ib] -= fx;
            forcesY[ib] -= fy;
          }
        }
      }
    }

    const damping = Math.pow(BASE_DAMPING, scale);
    const alphaScale = this.alpha * scale;
    let maxSpeedSq = 0;

    for (let i = 0; i < n; i++) {
      if (i === dragged) continue;
      const node = nodes[i];
      const vx = (node.vx + forcesX[i] * alphaScale) * damping;
      const vy = (node.vy + forcesY[i] * alphaScale) * damping;
      node.vx = vx;
      node.vy = vy;
      node.x += vx * scale;
      node.y += vy * scale;

      const s2 = vx * vx + vy * vy;
      if (s2 > maxSpeedSq) maxSpeedSq = s2;
    }

    if (dragged === -1) {
      this.alpha *= Math.pow(BASE_ALPHA_DECAY, scale);
    }
    return maxSpeedSq;
  }
}
