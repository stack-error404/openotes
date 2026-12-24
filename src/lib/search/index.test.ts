import { describe, expect, it } from 'vitest';
import type { Note } from '../notes/types';
import { searchNotes } from './index';

function makeNote(
  id: string,
  title: string,
  body: string,
  folder = '',
  updatedAt = 100,
): Note {
  return { id, title, body, folder, createdAt: 1, updatedAt };
}

describe('searchNotes', () => {
  const notes: Note[] = [
    makeNote('1', 'Corpo menciona sincronização', 'Texto sobre sincronização offline.', 'notas', 100),
    makeNote('2', 'Sincronização', 'Guia rápido de conflitos e rede.', 'projetos', 50),
    makeNote('3', 'Viagem', 'Fotos anexas: [praia-sol.png](anexo:a1) #ferias/verao', 'pessoal', 200),
    { ...makeNote('4', 'Apagada', 'Sincronização antiga', 'notas', 300), deletedAt: 400 },
  ];

  it('consulta vazia retorna todas ativas, mais recentes primeiro', () => {
    const hits = searchNotes(notes, '   ');
    expect(hits.map((h) => h.note.id)).toEqual(['3', '1', '2']);
  });

  it('ignora maiúsculas e acentos, e prioriza título sobre corpo', () => {
    const hits = searchNotes(notes, 'sincronizacao');
    expect(hits.map((h) => h.note.id)).toEqual(['2', '1']);

    const bodyHit = hits.find((h) => h.note.id === '1')!;
    expect(bodyHit.ranges.length).toBeGreaterThan(0);
    const [start, end] = bodyHit.ranges[0];
    expect(bodyHit.snippet.slice(start, end)).toBe('sincronização');
  });

  it('suporta frase exata, tag:, pasta: e anexo:', () => {
    expect(searchNotes(notes, '"guia rapido"').map((h) => h.note.id)).toEqual(['2']);
    expect(searchNotes(notes, 'tag:ferias').map((h) => h.note.id)).toEqual(['3']);
    expect(searchNotes(notes, 'pasta:projetos').map((h) => h.note.id)).toEqual(['2']);
    expect(searchNotes(notes, 'anexo:praia').map((h) => h.note.id)).toEqual(['3']);
  });

  it('exige que todos os termos casem', () => {
    expect(searchNotes(notes, 'sincronizacao pasta:pessoal')).toEqual([]);
  });
});
