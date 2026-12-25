import type { GraphData, NoteLink, NoteNode } from '../graph/types';

interface FolderDef {
  name: string;
  weight: number;
  topics: string[];
}

const FOLDERS: FolderDef[] = [
  {
    name: 'projetos',
    weight: 0.19,
    topics: ['Openotes', 'Arquitetura', 'Roadmap', 'Interface', 'Sincronização', 'Offline', 'PWA', 'Release'],
  },
  {
    name: 'estudos',
    weight: 0.2,
    topics: ['Algoritmos', 'Grafos', 'TypeScript', 'Svelte', 'Canvas', 'Matemática', 'Sistemas', 'Redes'],
  },
  {
    name: 'ideias',
    weight: 0.16,
    topics: ['Conceito', 'Experimento', 'Atalho', 'Visualização', 'Fluxo', 'Rascunho', 'Hipótese', 'Produto'],
  },
  {
    name: 'diario',
    weight: 0.17,
    topics: ['Registro', 'Retrospectiva', 'Planejamento', 'Foco', 'Resumo', 'Meta', 'Revisão', 'Log'],
  },
  {
    name: 'referencias',
    weight: 0.16,
    topics: ['Artigo', 'Livro', 'Documentação', 'Especificação', 'Guia', 'Link', 'Trecho', 'Nota'],
  },
  {
    name: 'saude',
    weight: 0.12,
    topics: ['Treino', 'Sono', 'Energia', 'Hábito', 'Corrida', 'Alimentação', 'Descanso', 'Rotina'],
  },
];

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

function allocateFolderCounts(total: number): number[] {
  if (total <= 0) return FOLDERS.map(() => 0);

  const counts = FOLDERS.map((f) => Math.floor(f.weight * total));
  let remainder = total - counts.reduce((acc, c) => acc + c, 0);

  const order = FOLDERS.map((f, idx) => ({
    idx,
    frac: f.weight * total - counts[idx],
  })).sort((a, b) => b.frac - a.frac || a.idx - b.idx);

  for (let i = 0; i < remainder; i++) {
    counts[order[i % order.length].idx]++;
  }
  return counts;
}

export function sampleGraph(count = 1000): GraphData {
  const n = Math.max(0, Math.floor(count));
  if (n === 0) return { nodes: [], links: [] };

  const rng = mulberry32(0x6f70656e); // seed fixa determinística
  const counts = allocateFolderCounts(n);

  const nodes: NoteNode[] = [];
  const folderGroups: string[][] = FOLDERS.map(() => []);

  let globalIdx = 1;
  for (let f = 0; f < FOLDERS.length; f++) {
    const def = FOLDERS[f];
    const folderCount = counts[f];
    for (let i = 0; i < folderCount; i++) {
      const id = `note-${String(globalIdx).padStart(4, '0')}`;
      const topic = def.topics[i % def.topics.length];
      nodes.push({
        id,
        title: `${topic} ${i + 1}`,
        folder: def.name,
        tags: [`#${def.name}`, ...(i % 7 === 0 ? ['#favorito'] : [])],
        kind: n >= 100 && globalIdx % 53 === 0 ? 'missing' : n >= 100 && globalIdx % 41 === 0 ? 'tag' : n >= 100 && globalIdx % 37 === 0 ? 'attachment' : 'note',
      });
      folderGroups[f].push(id);
      globalIdx++;
    }
  }

  const links: NoteLink[] = [];
  const seen = new Set<string>();

  const addLink = (a: string, b: string): boolean => {
    if (a === b) return false;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seen.has(key)) return false;
    seen.add(key);
    links.push({ source: a, target: b });
    return true;
  };

  if (n > 1) {
    // Conexões internas: cada pasta forma um subgrafo coeso com alguns hubs.
    for (const group of folderGroups) {
      if (group.length < 2) continue;

      const hubCount = Math.max(1, Math.min(4, Math.floor(group.length / 25)));
      // Cadeia básica para evitar ilhas dentro da pasta.
      for (let i = 1; i < group.length; i++) {
        const prev = i <= hubCount ? group[0] : group[Math.floor(rng() * i)];
        addLink(group[i], prev);
      }

      // Ligações extras dentro da pasta (efeito elástico ao arrastar).
      const extraIntra = Math.floor(group.length * 0.85);
      for (let i = 0; i < extraIntra; i++) {
        const useHub = rng() < 0.35;
        const a = group[useHub ? Math.floor(rng() * hubCount) : Math.floor(rng() * group.length)];
        const b = group[Math.floor(rng() * group.length)];
        addLink(a, b);
      }
    }

    // Pontes entre pastas diferentes (ligações "entre regiões").
    const nonEmptyGroups = folderGroups.filter((g) => g.length > 0);
    if (nonEmptyGroups.length >= 2) {
      const crossCount = Math.max(nonEmptyGroups.length - 1, Math.floor(n * 0.25));
      for (let i = 0; i < crossCount; i++) {
        const g1 = i % nonEmptyGroups.length;
        const g2 = (g1 + 1 + Math.floor(rng() * (nonEmptyGroups.length - 1))) % nonEmptyGroups.length;
        const a = nonEmptyGroups[g1][Math.floor(rng() * nonEmptyGroups[g1].length)];
        const b = nonEmptyGroups[g2][Math.floor(rng() * nonEmptyGroups[g2].length)];
        addLink(a, b);
      }
    }
  }

  if (n >= 100) {
    const orphan = nodes[n - 1].id;
    return { nodes, links: links.filter((link) => link.source !== orphan && link.target !== orphan) };
  }
  return { nodes, links };
}
