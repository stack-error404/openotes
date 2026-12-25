import { GraphSimulation } from './simulation';
import type { GraphData, GraphDisplay, GraphMode } from './types';

export type ToWorker =
  | { type: 'graph'; graph: GraphData; mode: GraphMode; state: Float32Array; ctrl: Float32Array; version: number }
  | { type: 'mode'; mode: GraphMode }
  | { type: 'display'; display: GraphDisplay }
  | { type: 'reduced'; value: boolean }
  | { type: 'drag'; id: string; x: number; y: number }
  | { type: 'release' }
  | { type: 'wake' }
  | { type: 'step'; dt: number; buffer: Float32Array | null };

export interface FromWorker {
  version: number;
  moving: boolean;
  data: Float32Array;
}

/**
 * Física em Web Worker. `view` é o espelho usado para desenhar e tocar;
 * sem suporte a Worker, a própria `view` é simulada na thread principal.
 */
export class PhysicsEngine {
  readonly view = new GraphSimulation();
  private worker: Worker | null = null;
  private version = 0;
  private busy = false;
  private buffer: Float32Array | null = null;
  private moving = true;
  /** Tempo acumulado enquanto o worker está ocupado. */
  private elapsed = 0;
  private draggedId: string | null = null;

  constructor(private onframe: () => void) {
    if (typeof Worker === 'undefined') return;
    try {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (event: MessageEvent<FromWorker>) => this.receive(event.data);
      this.worker.onerror = () => this.fallback();
    } catch {
      this.worker = null;
    }
  }

  private fallback(): void {
    this.worker?.terminate();
    this.worker = null;
    this.busy = false;
    this.moving = true;
    this.view.wake(1);
    this.onframe();
  }

  private send(message: ToWorker, transfer: Transferable[] = []): void {
    this.worker?.postMessage(message, transfer);
  }

  setGraph(graph: GraphData, mode: GraphMode): void {
    this.view.setGraph(graph, mode);
    this.sync();
  }

  /** Envia ao worker a topologia e as posições atuais. */
  private sync(): void {
    this.moving = true;
    if (!this.worker) return;
    const nodes = this.view.nodes;
    const state = new Float32Array(nodes.length * 4);
    nodes.forEach((node, i) => state.set([node.x, node.y, node.vx, node.vy], i * 4));
    this.version++;
    // Cópias simples: o grafo vem de estado reativo, que não pode ser clonado direto.
    const graph: GraphData = {
      nodes: nodes.map(({ id, title, folder, kind, tags, color }) => ({ id, title, folder, kind, color, tags: tags ? [...tags] : undefined })),
      links: this.view.links.map(({ source, target }) => ({ source, target })),
    };
    this.send({ type: 'graph', graph, mode: this.view.mode, state, ctrl: this.view.ctrl.slice(), version: this.version });
    if (this.draggedId) {
      const node = nodes[this.view.getNodeIndex(this.draggedId)];
      if (node) this.send({ type: 'drag', id: node.id, x: node.x, y: node.y });
    }
  }

  setMode(mode: GraphMode): void {
    this.view.setMode(mode);
    this.moving = true;
    this.send({ type: 'mode', mode });
  }

  setDisplay(display: GraphDisplay): void {
    this.view.setDisplay(display);
    this.moving = true;
    this.send({ type: 'display', display: { ...display } });
  }

  setReducedMotion(value: boolean): void {
    this.view.reducedMotion = value;
    this.send({ type: 'reduced', value });
  }

  drag(id: string, x: number, y: number): void {
    this.draggedId = id;
    this.moving = true;
    if (this.worker) {
      const node = this.view.nodes[this.view.getNodeIndex(id)];
      if (node) {
        node.x = x;
        node.y = y;
      }
      this.send({ type: 'drag', id, x, y });
    } else {
      this.view.drag(id, x, y);
    }
  }

  release(): void {
    this.draggedId = null;
    this.moving = true;
    if (this.worker) this.send({ type: 'release' });
    else this.view.release();
  }

  wake(): void {
    this.moving = true;
    if (this.worker) this.send({ type: 'wake' });
    else this.view.wake(1);
  }

  replay(): void {
    this.view.replay();
    this.sync();
  }

  /** Pede um passo. Retorna `true` enquanto houver movimento. */
  step(dt: number): boolean {
    if (!this.worker) {
      this.moving = this.view.step(dt);
      return this.moving;
    }
    this.elapsed = this.moving ? Math.min(0.05, this.elapsed + dt) : 0;
    if (this.moving && !this.busy) {
      this.busy = true;
      const buffer = this.buffer;
      this.buffer = null;
      const span = this.elapsed;
      this.elapsed = 0;
      this.send({ type: 'step', dt: span, buffer }, buffer ? [buffer.buffer] : []);
    }
    return this.moving;
  }

  private receive({ version, moving, data }: FromWorker): void {
    this.busy = false;
    this.buffer = data;
    if (version !== this.version) return;
    const nodes = this.view.nodes;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (node.id === this.draggedId) continue;
      node.x = data[i * 4];
      node.y = data[i * 4 + 1];
      node.vx = data[i * 4 + 2];
      node.vy = data[i * 4 + 3];
    }
    this.view.ctrl.set(data.subarray(nodes.length * 4));
    this.moving = moving || this.draggedId !== null;
    this.onframe();
  }

  destroy(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}
