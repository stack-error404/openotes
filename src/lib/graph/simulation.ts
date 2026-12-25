import type { GraphData, GraphDisplay, GraphMode, NoteNode, Point } from './types';
import { brainLayout } from '../brain';
import { QuadTree } from './quadtree';

export interface SimNode extends NoteNode, Point {
  vx: number;
  vy: number;
  tx: number;
  ty: number;
  /** Raio físico em unidades de mundo (cresce com o número de links). */
  r: number;
  /** Massa: notas com mais links são mais pesadas. */
  m: number;
}

export const DEFAULT_DISPLAY: GraphDisplay = {
  nodeSize: 1,
  linkWidth: 1,
  labelZoom: 0.75,
  centerForce: 1,
  repelForce: 1,
  linkForce: 1,
  linkDistance: 1,
  elasticity: 1,
  curvature: 1,
  damping: 1,
  brightness: 1,
};

const BASE_LINK_DISTANCE = 150;
const COLLIDE_PAD = 4;
const BASE_FRICTION = 0.13;
const ALPHA_DECAY = 0.99;
const MIN_ALPHA = 0.005;
const IDLE_SPEED = 0.06;
const MAX_SPEED = 45;
const FIXED_DT = 1 / 60;
const MAX_SUBSTEPS = 3;
/** Estiramento máximo que a mola de um link enxerga, para não explodir. */
const MAX_STRETCH = 300;
/** Quanto do deslocamento cada grau acompanha, e com que rigidez. */
const FOLLOW_WEIGHT = [0, 0.7, 0.4, 0.2];
const FOLLOW_STIFFNESS = [0, 0.05, 0.028, 0.016];

export class GraphSimulation {
  nodes: SimNode[] = [];
  links: GraphData['links'] = [];
  /** Índices planos das pontas de cada link válido. */
  linkA = new Int32Array(0);
  linkB = new Int32Array(0);
  /** Ponto do meio de cada curva (x, y) e sua velocidade. */
  ctrl = new Float32Array(0);
  ctrlV = new Float32Array(0);
  mode: GraphMode = 'brain';
  display: GraphDisplay = { ...DEFAULT_DISPLAY };
  reducedMotion = false;

  private adjacency: number[][] = [];
  private degree = new Int32Array(0);
  private index = new Map<string, number>();
  private tree = new QuadTree();
  private alpha = 1;
  private settled = false;
  private quiet = 0;
  /** Tempo ainda não simulado, em passos de 1/60 s. */
  private pending = 0;
  private moving = true;

  private dragged = -1;
  private dragFromX = 0;
  private dragFromY = 0;
  private dragVx = 0;
  private dragVy = 0;
  /** Vizinhos até 3º grau do nó arrastado. */
  private followers: number[] = [];
  private hop = new Uint8Array(0);
  private startX = new Float32Array(0);
  private startY = new Float32Array(0);

  setGraph(graph: GraphData, mode: GraphMode = this.mode): void {
    const old = new Map(this.nodes.map((node) => [node.id, node]));
    const oldCtrl = new Map<string, number>();
    for (let i = 0; i < this.linkA.length; i++) {
      oldCtrl.set(`${this.nodes[this.linkA[i]].id}\n${this.nodes[this.linkB[i]].id}`, i);
    }
    const previousCtrl = this.ctrl;
    const draggedId = this.dragged === -1 ? null : this.nodes[this.dragged].id;
    const targets = brainLayout.targets(graph.nodes);

    const n = graph.nodes.length;
    this.links = graph.links;
    this.index = new Map();
    graph.nodes.forEach((node, i) => this.index.set(node.id, i));

    this.adjacency = Array.from({ length: n }, () => []);
    this.degree = new Int32Array(n);
    const validA: number[] = [];
    const validB: number[] = [];
    for (const link of graph.links) {
      const a = this.index.get(link.source);
      const b = this.index.get(link.target);
      if (a === undefined || b === undefined || a === b) continue;
      this.adjacency[a].push(b);
      this.adjacency[b].push(a);
      this.degree[a]++;
      this.degree[b]++;
      validA.push(a);
      validB.push(b);
    }
    this.linkA = Int32Array.from(validA);
    this.linkB = Int32Array.from(validB);

    this.nodes = graph.nodes.map((node, i) => {
      const target = targets.get(node.id) ?? { x: Math.cos(i) * 500, y: Math.sin(i) * 400 };
      const previous = old.get(node.id);
      const links = this.degree[i];
      return {
        ...node,
        x: previous?.x ?? target.x,
        y: previous?.y ?? target.y,
        vx: previous?.vx ?? 0,
        vy: previous?.vy ?? 0,
        tx: target.x,
        ty: target.y,
        r: Math.min(26, 7 + 3 * Math.sqrt(links)),
        m: 1 + 0.35 * Math.sqrt(links),
      };
    });

    this.ctrl = new Float32Array(validA.length * 2);
    this.ctrlV = new Float32Array(validA.length * 2);
    for (let i = 0; i < validA.length; i++) {
      const a = this.nodes[validA[i]];
      const b = this.nodes[validB[i]];
      const kept = oldCtrl.get(`${a.id}\n${b.id}`);
      this.ctrl[i * 2] = kept === undefined ? (a.x + b.x) / 2 : previousCtrl[kept * 2];
      this.ctrl[i * 2 + 1] = kept === undefined ? (a.y + b.y) / 2 : previousCtrl[kept * 2 + 1];
    }

    this.hop = new Uint8Array(n);
    this.startX = new Float32Array(n);
    this.startY = new Float32Array(n);
    this.followers = [];
    this.dragged = -1;
    if (draggedId !== null) {
      const index = this.index.get(draggedId);
      if (index !== undefined) this.grab(index);
    }
    this.mode = mode;
    this.wakeUp(1);
  }

  setMode(mode: GraphMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.wakeUp(1);
  }

  setDisplay(display: Partial<GraphDisplay>): void {
    const prev = this.display;
    const next: GraphDisplay = { ...prev, ...display };
    const changed = (Object.keys(next) as (keyof GraphDisplay)[]).some((key) => next[key] !== prev[key]);
    this.display = next;
    if (changed) this.wakeUp(0.8);
  }

  /** Reinicia a animação de montagem sem alterar nós ou links. */
  replay(): void {
    const n = this.nodes.length;
    if (n === 0) return;
    for (let i = 0; i < n; i++) {
      const node = this.nodes[i];
      if (this.mode === 'brain') {
        const angle = i * 2.399963229728653;
        const radius = 60 + Math.sqrt(i / n) * 260;
        node.x = Math.cos(angle) * radius;
        node.y = Math.sin(angle) * radius;
      } else {
        node.x *= 0.2;
        node.y *= 0.2;
      }
      node.vx = 0;
      node.vy = 0;
    }
    for (let i = 0; i < this.linkA.length; i++) {
      this.ctrl[i * 2] = (this.nodes[this.linkA[i]].x + this.nodes[this.linkB[i]].x) / 2;
      this.ctrl[i * 2 + 1] = (this.nodes[this.linkA[i]].y + this.nodes[this.linkB[i]].y) / 2;
    }
    this.ctrlV.fill(0);
    this.dragged = -1;
    this.wakeUp(1);
  }

  getNodeIndex(id: string | null): number {
    if (id === null) return -1;
    return this.index.get(id) ?? -1;
  }

  getAdjacency(index: number): number[] {
    return this.adjacency[index] ?? [];
  }

  wake(minAlpha = 0.6): void {
    this.wakeUp(minAlpha);
  }

  private wakeUp(alpha: number): void {
    this.alpha = Math.max(this.alpha, alpha);
    this.settled = false;
    this.quiet = 0;
    this.moving = true;
  }

  /** Começa um arrasto: registra quem acompanha e de onde cada um partiu. */
  private grab(index: number): void {
    this.dragged = index;
    this.hop.fill(0);
    this.followers = [];
    let frontier = [index];
    for (let depth = 1; depth <= 3; depth++) {
      const next: number[] = [];
      for (const from of frontier) {
        for (const to of this.adjacency[from]) {
          if (to === index || this.hop[to]) continue;
          this.hop[to] = depth;
          next.push(to);
          this.followers.push(to);
        }
      }
      frontier = next;
    }
    for (const i of this.followers) {
      this.startX[i] = this.nodes[i].x;
      this.startY[i] = this.nodes[i].y;
    }
    this.dragFromX = this.nodes[index].x;
    this.dragFromY = this.nodes[index].y;
    this.dragVx = 0;
    this.dragVy = 0;
  }

  /** Move o nó arrastado; os ligados seguem com atraso nos próximos passos. */
  drag(id: string, x: number, y: number): void {
    const index = this.index.get(id);
    if (index === undefined) return;
    if (index !== this.dragged) this.grab(index);
    const node = this.nodes[index];
    this.dragVx = this.dragVx * 0.4 + (x - node.x) * 0.6;
    this.dragVy = this.dragVy * 0.4 + (y - node.y) * 0.6;
    node.x = x;
    node.y = y;
    node.vx = 0;
    node.vy = 0;
    this.wakeUp(1);
  }

  dragNeighbors(id: string, x: number, y: number): void {
    this.drag(id, x, y);
  }

  release(): void {
    if (this.dragged === -1) return;
    const node = this.nodes[this.dragged];
    if (node && !this.reducedMotion) {
      // O nó mantém o impulso do gesto, passa um pouco do ponto e assenta.
      const speed = Math.hypot(this.dragVx, this.dragVy);
      const limit = speed > 30 ? 30 / speed : 1;
      node.vx = this.dragVx * limit;
      node.vy = this.dragVy * limit;
    }
    this.dragged = -1;
    this.followers = [];
    this.hop.fill(0);
    this.wakeUp(0.7);
  }

  /**
   * Avança a simulação de forma independente da taxa de quadros.
   * Retorna `false` quando o sistema já assentou.
   */
  step(dt: number = FIXED_DT): boolean {
    if (this.nodes.length === 0) return false;
    if (this.settled && this.dragged === -1) return false;

    // Passo fixo: o resultado é o mesmo em telas de 60 ou 120 Hz.
    this.pending = Math.min(MAX_SUBSTEPS, this.pending + Math.max(0, dt) * 60);
    while (this.pending >= 0.999) {
      this.pending -= 1;
      this.moving = this.tick();
      if (!this.moving) break;
    }
    return this.moving;
  }

  private tick(): boolean {
    const speed = this.stepOnce(1);
    // Vários passos parados seguidos: o ponto de retorno de uma oscilação não conta.
    const still = this.dragged === -1 && (speed < IDLE_SPEED || this.alpha < MIN_ALPHA / 5);
    const cooled = this.mode === 'brain' || this.alpha < MIN_ALPHA * 4;
    this.quiet = still && cooled ? this.quiet + 1 : 0;
    if (this.quiet < 30) return true;
    this.settled = true;
    return false;
  }

  private stepOnce(scale: number): number {
    const nodes = this.nodes;
    const n = nodes.length;
    const dragged = this.dragged;
    const d = this.display;
    const isBrain = this.mode === 'brain';
    const elasticity = Math.max(0.1, d.elasticity);
    const friction = Math.min(0.6, Math.max(0.03, BASE_FRICTION * d.damping * (this.reducedMotion ? 3 : 1)));
    const linkDistance = Math.max(10, BASE_LINK_DISTANCE * Math.max(0.1, d.linkDistance));
    const alpha = Math.max(this.alpha, 0);

    const tree = this.tree;
    tree.build(nodes);

    const ax = new Float64Array(n);
    const ay = new Float64Array(n);

    if (isBrain) {
      for (let i = 0; i < n; i++) {
        if (i === dragged || this.hop[i]) continue;
        const a = nodes[i];
        // Presa de leve à sua região da silhueta.
        ax[i] = ((a.tx - a.x) * 0.018 * elasticity) / a.m;
        ay[i] = ((a.ty - a.y) * 0.018 * elasticity) / a.m;
      }
    } else {
      const center = 0.0006 * Math.max(0, d.centerForce);
      const charge = 90 * Math.max(0, d.repelForce) * alpha;
      for (let i = 0; i < n; i++) {
        if (i === dragged) continue;
        const a = nodes[i];
        ax[i] = -a.x * center * alpha;
        ay[i] = -a.y * center * alpha;
        if (charge > 0) tree.repel(nodes, i, charge / a.m, ax, ay);
      }
      const stiffness = 0.06 * Math.max(0, d.linkForce) * elasticity * alpha;
      for (let i = 0; i < this.linkA.length; i++) {
        const ia = this.linkA[i];
        const ib = this.linkB[i];
        const a = nodes[ia];
        const b = nodes[ib];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 1;
        const k = stiffness / Math.max(1, Math.min(this.degree[ia], this.degree[ib]));
        const force = (Math.min(dist - linkDistance, MAX_STRETCH) / dist) * k;
        ax[ia] += (dx * force) / a.m;
        ay[ia] += (dy * force) / a.m;
        ax[ib] -= (dx * force) / b.m;
        ay[ib] -= (dy * force) / b.m;
      }
    }

    // Elástico: quem está ligado ao nó arrastado persegue o deslocamento dele.
    if (dragged !== -1) {
      const root = nodes[dragged];
      const moveX = root.x - this.dragFromX;
      const moveY = root.y - this.dragFromY;
      for (const i of this.followers) {
        const depth = this.hop[i];
        const node = nodes[i];
        const k = (FOLLOW_STIFFNESS[depth] * elasticity) / node.m;
        ax[i] += (this.startX[i] + moveX * FOLLOW_WEIGHT[depth] - node.x) * k;
        ay[i] += (this.startY[i] + moveY * FOLLOW_WEIGHT[depth] - node.y) * k;
      }
      this.dragVx *= Math.pow(0.8, scale);
      this.dragVy *= Math.pow(0.8, scale);
    }

    let maxSpeed = 0;
    for (let i = 0; i < n; i++) {
      if (i === dragged) continue;
      const node = nodes[i];
      const keep = Math.pow(1 - friction / Math.sqrt(node.m), scale);
      let vx = (node.vx + ax[i] * scale) * keep;
      let vy = (node.vy + ay[i] * scale) * keep;
      const speed = Math.hypot(vx, vy);
      if (speed > MAX_SPEED) {
        vx *= MAX_SPEED / speed;
        vy *= MAX_SPEED / speed;
      }
      node.vx = vx;
      node.vy = vy;
      node.x += vx * scale;
      node.y += vy * scale;
      if (speed > maxSpeed) maxSpeed = speed;
    }

    // Sem sobreposição.
    tree.build(nodes);
    for (let pass = 0; pass < 3; pass++) {
      let worst = 0;
      for (let i = 0; i < n; i++) worst = Math.max(worst, tree.collide(nodes, i, COLLIDE_PAD, dragged));
      // Sobreposição que ainda resta conta como movimento.
      if (pass === 0 && worst > 1 && this.alpha >= MIN_ALPHA) maxSpeed = Math.max(maxSpeed, IDLE_SPEED * 2);
      if (worst <= 1) break;
    }

    maxSpeed = Math.max(maxSpeed, this.stepCurves(scale, friction, linkDistance));
    if (dragged === -1) this.alpha *= Math.pow(ALPHA_DECAY, scale);
    return maxSpeed;
  }

  /** O meio de cada linha segue o centro com atraso; frouxa curva, esticada endireita. */
  private stepCurves(scale: number, friction: number, linkDistance: number): number {
    const nodes = this.nodes;
    const ctrl = this.ctrl;
    const vel = this.ctrlV;
    const curvature = Math.max(0, this.display.curvature);
    const spring = 0.07 * Math.max(0.1, this.display.elasticity);
    const keep = Math.pow(1 - Math.min(0.7, friction * 1.1), scale);
    const isBrain = this.mode === 'brain';
    let maxSpeed = 0;

    for (let i = 0; i < this.linkA.length; i++) {
      const a = nodes[this.linkA[i]];
      const b = nodes[this.linkB[i]];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const rest = isBrain ? Math.hypot(b.tx - a.tx, b.ty - a.ty) || 1 : linkDistance;
      const ratio = len / rest;
      const slack = Math.max(0, 1 - ratio);
      const taut = ratio > 1 ? 1 / (ratio * ratio) : 1;
      const sag = curvature * len * (0.07 * taut + 0.22 * slack) * (i & 1 ? 1 : -1);
      const tx = (a.x + b.x) / 2 - (dy / len) * sag;
      const ty = (a.y + b.y) / 2 + (dx / len) * sag;
      const j = i * 2;

      if (this.reducedMotion || curvature === 0) {
        ctrl[j] = tx;
        ctrl[j + 1] = ty;
        vel[j] = vel[j + 1] = 0;
        continue;
      }

      vel[j] = (vel[j] + (tx - ctrl[j]) * spring * scale) * keep;
      vel[j + 1] = (vel[j + 1] + (ty - ctrl[j + 1]) * spring * scale) * keep;
      ctrl[j] += vel[j] * scale;
      ctrl[j + 1] += vel[j + 1] * scale;

      // Limita o quanto a curva pode se afastar do centro.
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const off = Math.hypot(ctrl[j] - mx, ctrl[j + 1] - my);
      const max = len * 0.45 + 6;
      if (off > max) {
        ctrl[j] = mx + ((ctrl[j] - mx) * max) / off;
        ctrl[j + 1] = my + ((ctrl[j + 1] - my) * max) / off;
      }
      const speed = Math.abs(vel[j]) + Math.abs(vel[j + 1]);
      if (speed > maxSpeed) maxSpeed = speed;
    }
    return maxSpeed;
  }
}
