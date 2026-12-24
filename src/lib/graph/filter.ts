import type { GraphData, GraphFilters, GraphGroup, NoteNode } from './types';

function matchesGroup(node: NoteNode, query: string): boolean {
  const term = query.trim().toLocaleLowerCase();
  if (!term) return false;
  if (term.startsWith('tag:')) {
    const tag = term.slice(4).replace(/^#/, '');
    return !!tag && (node.tags ?? []).some((value) => value.replace(/^#/, '').toLocaleLowerCase() === tag);
  }
  return node.title.toLocaleLowerCase().includes(term);
}

export function filterGraph(graph: GraphData, filters: GraphFilters, groups: GraphGroup[]): GraphData {
  const connected = new Set<string>();
  for (const link of graph.links) {
    connected.add(link.source);
    connected.add(link.target);
  }
  const query = filters.query.trim().toLocaleLowerCase();
  const nodes = graph.nodes.filter((node) => {
    if (!filters.showTags && node.kind === 'tag') return false;
    if (!filters.showAttachments && node.kind === 'attachment') return false;
    if (filters.existingOnly && node.kind === 'missing') return false;
    if (!filters.showOrphans && !connected.has(node.id)) return false;
    if (query && !`${node.title} ${node.folder} ${(node.tags ?? []).join(' ')}`.toLocaleLowerCase().includes(query)) return false;
    return true;
  }).map((node) => {
    const group = groups.find((candidate) => matchesGroup(node, candidate.query));
    return group ? { ...node, color: group.color } : { ...node };
  });
  const ids = new Set(nodes.map((node) => node.id));
  const links = graph.links.filter((link) => ids.has(link.source) && ids.has(link.target));
  return { nodes, links };
}
