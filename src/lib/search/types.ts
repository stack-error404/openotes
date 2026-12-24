import type { Note } from '../notes/types';

export interface SearchHit {
  note: Note;
  /** Trecho do corpo em volta do primeiro termo encontrado. */
  snippet: string;
  /** Intervalos [início, fim) dentro de snippet, para destacar sem HTML. */
  ranges: [number, number][];
}

/**
 * src/lib/search/index.ts: export function searchNotes(notes, query): SearchHit[]
 * Sem diferenciar maiúsculas e acentos; todos os termos precisam casar;
 * "frase exata", tag:nome, pasta:nome, anexo:nome. Título pesa mais que corpo.
 * Consulta vazia: todas, mais recentes primeiro.
 */
