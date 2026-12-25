import { describe, expect, it } from 'vitest';
import type { NoteNode } from '../graph/types';
import { brainLayout, isPointInOutline } from './index';

function makeNodes(count: number, folders: string[]): NoteNode[] {
  const nodes: NoteNode[] = [];
  for (let i = 0; i < count; i++) {
    nodes.push({
      id: `note-${String(i).padStart(4, '0')}`,
      title: `Nota ${i}`,
      folder: folders[i % folders.length],
    });
  }
  return nodes;
}

function bounds(points: { x: number; y: number }[]) {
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

describe('brainLayout', () => {
  it('possui contorno fechado, centrado na origem e largura próxima de 2000', () => {
    const { outline } = brainLayout;
    expect(outline.length).toBeGreaterThan(50);

    const first = outline[0];
    const last = outline[outline.length - 1];
    expect(last.x).toBeCloseTo(first.x, 6);
    expect(last.y).toBeCloseTo(first.y, 6);

    const b = bounds(outline);
    expect(b.width).toBeCloseTo(2000, 0);
    expect((b.minX + b.maxX) / 2).toBeCloseTo(0, 0);
    expect((b.minY + b.maxY) / 2).toBeCloseTo(0, 0);
    expect(b.height).toBeGreaterThan(1000);
    expect(b.height).toBeLessThan(1800);
  });

  it('tem frente à esquerda e parte inferior direita mais proeminente (cerebelo)', () => {
    const { outline } = brainLayout;
    const frontHalf = outline.filter((p) => p.x < -500);
    const backHalf = outline.filter((p) => p.x > 300);

    const maxFrontY = Math.max(...frontHalf.map((p) => p.y));
    const maxBackY = Math.max(...backHalf.map((p) => p.y));
    expect(maxBackY).toBeGreaterThan(maxFrontY);
  });

  it('tem sulcos, estrias e partículas dentro da forma', () => {
    expect(brainLayout.sulci.length).toBeGreaterThan(8);
    expect(brainLayout.striations.length).toBeGreaterThan(2);
    expect(brainLayout.particles.length).toBeGreaterThan(300);
    for (const line of [...brainLayout.sulci, ...brainLayout.striations, brainLayout.particles]) {
      const inside = line.filter((p) => isPointInOutline(p)).length;
      expect(inside / line.length).toBeGreaterThan(0.9);
    }
  });

  it('retorna mapa vazio para lista vazia', () => {
    const targets = brainLayout.targets([]);
    expect(targets.size).toBe(0);
  });

  it('coloca todos os 1000 alvos dentro da silhueta e preenche toda a largura', () => {
    const folders = ['projetos', 'estudos', 'ideias', 'diario', 'referencias', 'saude'];
    const nodes = makeNodes(1000, folders);
    const targets = brainLayout.targets(nodes);

    expect(targets.size).toBe(nodes.length);
    const pts = Array.from(targets.values());
    for (const p of pts) {
      expect(isPointInOutline(p, brainLayout.outline)).toBe(true);
    }

    const b = bounds(pts);
    const outlineBounds = bounds(brainLayout.outline);
    expect(b.width).toBeGreaterThan(outlineBounds.width * 0.82);
    expect(b.height).toBeGreaterThan(outlineBounds.height * 0.78);
  });

  it('é determinístico mesmo com nós embaralhados', () => {
    const folders = ['projetos', 'estudos', 'ideias', 'diario', 'referencias', 'saude'];
    const nodes = makeNodes(180, folders);
    const reversed = nodes.slice().reverse();

    const t1 = brainLayout.targets(nodes);
    const t2 = brainLayout.targets(reversed);

    expect(t1.size).toBe(t2.size);
    for (const node of nodes) {
      expect(t1.get(node.id)).toEqual(t2.get(node.id));
    }
  });

  it('agrupa notas da mesma pasta em regiões distintas', () => {
    const folders = ['a', 'b', 'c', 'd', 'e', 'f'];
    const nodes = makeNodes(600, folders);
    const targets = brainLayout.targets(nodes);

    const centroids = new Map<string, { x: number; y: number }>();
    for (const folder of folders) {
      const fNodes = nodes.filter((n) => n.folder === folder);
      let sx = 0;
      let sy = 0;
      for (const n of fNodes) {
        const p = targets.get(n.id)!;
        sx += p.x;
        sy += p.y;
      }
      centroids.set(folder, { x: sx / fNodes.length, y: sy / fNodes.length });
    }

    // Cada nó deve estar em média mais perto do centroide da própria pasta do que das demais.
    let closerToOwn = 0;
    for (const n of nodes) {
      const p = targets.get(n.id)!;
      const own = centroids.get(n.folder)!;
      const ownDist = (p.x - own.x) ** 2 + (p.y - own.y) ** 2;
      let nearestFolder = n.folder;
      let nearestDist = ownDist;
      for (const [f, c] of centroids) {
        const d = (p.x - c.x) ** 2 + (p.y - c.y) ** 2;
        if (d < nearestDist) {
          nearestDist = d;
          nearestFolder = f;
        }
      }
      if (nearestFolder === n.folder) closerToOwn++;
    }

    expect(closerToOwn / nodes.length).toBeGreaterThan(0.85);
  });
});
