import { describe, expect, it } from 'vitest';
import type { Note } from './types';
import { backlinks, buildGraph, parseLinks, parseTags } from './links';

function makeNote(id: string, title: string, body: string, folder = ''): Note {
  return { id, title, body, folder, createdAt: 1, updatedAt: 1 };
}

describe('parseLinks', () => {
  it('extrai wikilinks simples, aliases e ignora seções e duplicatas', () => {
    const body = 'Veja [[Alpha]], [[Alpha|apelido]], [[Beta#Resumo]] e `[[Ignorado]]`.\n```md\n[[Bloco]]\n```';
    expect(parseLinks(body)).toEqual(['Alpha', 'Beta']);
  });
});

describe('parseTags', () => {
  it('extrai etiquetas válidas e ignora código e títulos markdown', () => {
    const body = '# Título\nTexto com #ideia, #projeto/v2 e #ideia.\n`#inline` e #123';
    expect(parseTags(body)).toEqual(['#ideia', '#projeto/v2']);
  });
});

describe('backlinks', () => {
  it('encontra notas que referenciam o título alvo (sem contar excluídas)', () => {
    const notes: Note[] = [
      makeNote('1', 'Central', ''),
      makeNote('2', 'Origem', 'Liga com [[central|a central]]'),
      makeNote('3', 'Outra', 'Sem ligação'),
      { ...makeNote('4', 'Apagada', '[[Central]]'), deletedAt: 10 },
    ];
    expect(backlinks(notes, '1').map((n) => n.id)).toEqual(['2']);
  });
});

describe('buildGraph', () => {
  it('cria nós de nota, missing, tag e attachment com links corretos', () => {
    const notes: Note[] = [
      makeNote('n1', 'Nota Um', 'Conecta com [[Nota Dois]], [[Futura]] e [foto.png](anexo:a1). #foco', 'projetos'),
      makeNote('n2', 'Nota Dois', 'Volta para [[Nota Um]]. #foco', 'estudos'),
    ];
    const graph = buildGraph(notes);

    const byId = new Map(graph.nodes.map((n) => [n.id, n]));
    expect(byId.get('n1')?.kind).toBe('note');
    expect(byId.get('n2')?.kind).toBe('note');
    expect(byId.get('missing:futura')?.kind).toBe('missing');
    expect(byId.get('tag:#foco')?.kind).toBe('tag');
    expect(byId.get('attachment:a1')?.kind).toBe('attachment');
    expect(byId.get('attachment:a1')?.title).toBe('foto.png');

    // n1-n2 (deduplicado), n1-missing:futura, n1-tag:#foco, n2-tag:#foco, n1-attachment:a1
    expect(graph.links).toHaveLength(5);
  });
});
