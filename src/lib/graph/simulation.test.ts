import { describe, expect, it } from 'vitest';
import { DEFAULT_DISPLAY, GraphSimulation } from './simulation';
import type { GraphData } from './types';

const graph: GraphData = {
  nodes: Array.from({ length: 1000 }, (_, i) => ({
    id: `n${i}`,
    title: `Node ${i}`,
    folder: `f${i % 6}`,
  })),
  links: Array.from({ length: 999 }, (_, i) => ({
    source: `n${i}`,
    target: `n${i + 1}`,
  })),
};

describe('GraphSimulation', () => {
  it('mantém nós afastados no modo livre', () => {
    const sim = new GraphSimulation();
    sim.setGraph({ nodes: graph.nodes.slice(0, 80), links: [] }, 'free');
    for (let i = 0; i < 240; i++) sim.step(1 / 60);
    expect(Math.hypot(sim.nodes[0].x - sim.nodes[79].x, sim.nodes[0].y - sim.nodes[79].y)).toBeGreaterThan(10);
  });

  it('move vizinhos no arrasto (1º grau mais que 2º grau) e não altera links', () => {
    const sim = new GraphSimulation();
    sim.setGraph(graph, 'brain');
    const before = JSON.stringify(sim.links);
    const a = sim.nodes[0];
    const b = sim.nodes[1]; // 1º grau
    const c = sim.nodes[2]; // 2º grau
    const d = sim.nodes[50]; // distante
    const bx = b.x;
    const by = b.y;
    const cx = c.x;
    const cy = c.y;
    const dx = d.x;
    const dy = d.y;

    sim.dragNeighbors(a.id, a.x + 100, a.y + 60);
    // Os ligados seguem com atraso, não no mesmo instante.
    expect(Math.hypot(b.x - bx, b.y - by)).toBe(0);
    for (let i = 0; i < 6; i++) sim.step(1 / 60);

    const moved1 = Math.hypot(b.x - bx, b.y - by);
    const moved2 = Math.hypot(c.x - cx, c.y - cy);
    const movedFar = Math.hypot(d.x - dx, d.y - dy);

    expect(moved1).toBeGreaterThan(moved2);
    expect(moved2).toBeGreaterThan(1);
    expect(movedFar).toBeLessThan(moved2);
    expect(JSON.stringify(sim.links)).toBe(before);
  });

  it('executa um passo com 1000 nós em menos de 100 ms', () => {
    const sim = new GraphSimulation();
    sim.setGraph(graph, 'free');
    const start = performance.now();
    sim.step(1 / 60);
    expect(performance.now() - start).toBeLessThan(100);
  });

  it('é independente da taxa de quadros (120 Hz vs 60 Hz)', () => {
    const subset: GraphData = {
      nodes: graph.nodes.slice(0, 60),
      links: graph.links.slice(0, 59),
    };
    const sim60 = new GraphSimulation();
    const sim120 = new GraphSimulation();
    sim60.setGraph(subset, 'free');
    sim120.setGraph(subset, 'free');

    for (let i = 0; i < 60; i++) {
      sim60.step(1 / 60);
      sim120.step(1 / 120);
      sim120.step(1 / 120);
    }

    let maxDiff = 0;
    for (let i = 0; i < subset.nodes.length; i++) {
      const diff = Math.hypot(
        sim60.nodes[i].x - sim120.nodes[i].x,
        sim60.nodes[i].y - sim120.nodes[i].y,
      );
      if (diff > maxDiff) maxDiff = diff;
    }
    expect(maxDiff).toBeLessThan(15);
  });

  it('assenta e retorna false quando ocioso', () => {
    const sim = new GraphSimulation();
    sim.setGraph({ nodes: graph.nodes.slice(0, 20), links: [] }, 'brain');
    let running = true;
    for (let i = 0; i < 2000 && running; i++) {
      running = sim.step(1 / 60);
    }
    expect(running).toBe(false);
  });

  it('replay reinicia a animação e retorna os nós para a silhueta', () => {
    const sim = new GraphSimulation();
    sim.setGraph({ nodes: graph.nodes.slice(0, 40), links: [] }, 'brain');
    const targetX = sim.nodes[0].tx;
    const targetY = sim.nodes[0].ty;

    sim.replay();
    expect(Math.hypot(sim.nodes[0].x - targetX, sim.nodes[0].y - targetY)).toBeGreaterThan(20);
    expect(sim.step(1 / 60)).toBe(true);
  });

  it('respeita multiplicadores de força em GraphDisplay', () => {
    const subset: GraphData = {
      nodes: graph.nodes.slice(0, 40),
      links: [],
    };
    const simWeak = new GraphSimulation();
    const simStrong = new GraphSimulation();
    simWeak.setGraph(subset, 'free');
    simStrong.setGraph(subset, 'free');
    simWeak.setDisplay({ ...DEFAULT_DISPLAY, repelForce: 0.2 });
    simStrong.setDisplay({ ...DEFAULT_DISPLAY, repelForce: 3.0 });

    for (let i = 0; i < 60; i++) {
      simWeak.step(1 / 60);
      simStrong.step(1 / 60);
    }

    const spread = (s: GraphSimulation) =>
      s.nodes.reduce((acc, n) => acc + Math.hypot(n.x, n.y), 0) / s.nodes.length;

    expect(spread(simStrong)).toBeGreaterThan(spread(simWeak));
  });

  it('passa do ponto ao soltar e depois assenta na região', () => {
    const sim = new GraphSimulation();
    sim.setGraph({ nodes: graph.nodes.slice(0, 3), links: [] }, 'brain');
    const node = sim.nodes[0];
    sim.drag(node.id, node.tx + 200, node.ty);
    sim.step(1 / 60);
    for (let i = 0; i < 20; i++) sim.step(1 / 60);
    sim.release();
    let min = Infinity;
    let running = true;
    for (let i = 0; i < 1000 && running; i++) {
      running = sim.step(1 / 60);
      min = Math.min(min, node.x - node.tx);
    }
    expect(min).toBeLessThan(-5);
    expect(Math.abs(node.x - node.tx)).toBeLessThan(5);
    expect(running).toBe(false);
  });

  it('não deixa as notas se sobreporem', () => {
    const sim = new GraphSimulation();
    sim.setGraph({ nodes: graph.nodes.slice(0, 30), links: [] }, 'brain');
    for (const node of sim.nodes) node.tx = node.ty = node.x = node.y = 0;
    for (let i = 0; i < 600; i++) sim.step(1 / 60);
    let closest = Infinity;
    for (let i = 0; i < 30; i++) {
      for (let j = i + 1; j < 30; j++) {
        closest = Math.min(closest, Math.hypot(sim.nodes[i].x - sim.nodes[j].x, sim.nodes[i].y - sim.nodes[j].y));
      }
    }
    expect(closest).toBeGreaterThan(8);
  });

  it('mantém linkA e linkB sincronizados com os links válidos', () => {
    const sim = new GraphSimulation();
    sim.setGraph(
      {
        nodes: [
          { id: 'a', title: 'A', folder: 'f' },
          { id: 'b', title: 'B', folder: 'f' },
        ],
        links: [
          { source: 'a', target: 'b' },
          { source: 'a', target: 'a' },
          { source: 'a', target: 'missing' },
        ],
      },
      'brain',
    );
    expect(sim.linkA.length).toBe(1);
    expect(sim.linkB.length).toBe(1);
    expect(sim.nodes[sim.linkA[0]].id).toBe('a');
    expect(sim.nodes[sim.linkB[0]].id).toBe('b');
  });
});
