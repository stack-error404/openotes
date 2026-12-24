import { describe, expect, it } from 'vitest';
import { sampleGraph } from './index';

describe('sampleGraph', () => {
  it('gera 1000 notas e cerca de 6 pastas por padrão', () => {
    const graph = sampleGraph();
    expect(graph.nodes).toHaveLength(1000);

    const folders = new Set(graph.nodes.map((n) => n.folder));
    expect(folders.size).toBe(6);

    const ids = new Set(graph.nodes.map((n) => n.id));
    expect(ids.size).toBe(1000);
  });

  it('é determinístico', () => {
    const g1 = sampleGraph(240);
    const g2 = sampleGraph(240);
    expect(g1).toEqual(g2);
  });

  it('respeita count customizado e casos extremos', () => {
    expect(sampleGraph(0)).toEqual({ nodes: [], links: [] });
    const single = sampleGraph(1);
    expect(single.nodes).toHaveLength(1);
    expect(single.links).toHaveLength(0);

    const small = sampleGraph(50);
    expect(small.nodes).toHaveLength(50);
    expect(small.links.length).toBeGreaterThan(40);
  });

  it('gera links válidos, sem auto-loops e sem duplicatas', () => {
    const graph = sampleGraph(300);
    const ids = new Set(graph.nodes.map((n) => n.id));
    const seen = new Set<string>();

    for (const link of graph.links) {
      expect(ids.has(link.source)).toBe(true);
      expect(ids.has(link.target)).toBe(true);
      expect(link.source).not.toBe(link.target);

      const key = link.source < link.target
        ? `${link.source}|${link.target}`
        : `${link.target}|${link.source}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
  });

  it('possui ligações dentro das pastas e entre pastas distintas', () => {
    const graph = sampleGraph(400);
    const folderById = new Map(graph.nodes.map((n) => [n.id, n.folder]));

    let intra = 0;
    let cross = 0;
    for (const link of graph.links) {
      if (folderById.get(link.source) === folderById.get(link.target)) {
        intra++;
      } else {
        cross++;
      }
    }

    expect(intra).toBeGreaterThan(cross);
    expect(cross).toBeGreaterThan(0);
  });
});
