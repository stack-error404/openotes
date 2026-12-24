import { describe, expect, it } from 'vitest';
import { filterGraph } from './filter';
import type { GraphData, GraphFilters } from './types';

const graph: GraphData = {
  nodes: [
    { id: 'a', title: 'Alpha', folder: 'work', tags: ['#focus'] },
    { id: 'b', title: 'Beta', folder: 'work', kind: 'tag' },
    { id: 'c', title: 'Photo', folder: 'media', kind: 'attachment' },
    { id: 'd', title: 'Gone', folder: 'work', kind: 'missing' },
    { id: 'e', title: 'Solo', folder: 'other' },
  ],
  links: [{ source: 'a', target: 'b' }, { source: 'a', target: 'c' }, { source: 'a', target: 'd' }],
};
const all: GraphFilters = { query: '', showTags: true, showAttachments: true, existingOnly: false, showOrphans: true };

describe('filterGraph', () => {
  it('filtra tipos e conserva apenas links com duas pontas visíveis', () => {
    const result = filterGraph(graph, { ...all, showTags: false, showAttachments: false, existingOnly: true, showOrphans: false }, []);
    expect(result.nodes.map((node) => node.id)).toEqual(['a']);
    expect(result.links).toEqual([]);
    expect(graph.nodes).toHaveLength(5);
  });
  it('busca sem diferenciar maiúsculas e aplica primeiro grupo correspondente', () => {
    const result = filterGraph(graph, { ...all, query: 'ALPHA' }, [
      { query: 'tag:#focus', color: '#123456' },
      { query: 'alpha', color: '#abcdef' },
    ]);
    expect(result.nodes).toEqual([{ ...graph.nodes[0], color: '#123456' }]);
    expect(result.links).toEqual([]);
  });
  it('não altera a entrada', () => {
    filterGraph(graph, all, [{ query: 'Alpha', color: '#123456' }]);
    expect(graph.nodes[0].color).toBeUndefined();
  });
});
