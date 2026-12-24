export interface Note {
  id: string;
  title: string;
  /** '' = raiz */
  folder: string;
  /** Markdown; [[Título]] ou [[Título|texto]] criam links, #tag cria etiqueta. */
  body: string;
  createdAt: number;
  updatedAt: number;
  /** Exclusão lógica, para a sincronização da etapa 3. */
  deletedAt?: number;
}

export interface NoteStore {
  list(): Promise<Note[]>;
  get(id: string): Promise<Note | undefined>;
  create(input: { title: string; folder?: string; body?: string }): Promise<Note>;
  update(id: string, patch: Partial<Pick<Note, 'title' | 'folder' | 'body'>>): Promise<Note>;
  remove(id: string): Promise<void>;
}

/**
 * Módulos (ver SPEC.md):
 *   store.ts  export const noteStore: NoteStore            (IndexedDB)
 *   links.ts  parseLinks(body): string[]; parseTags(body): string[];
 *             backlinks(notes, id): Note[];
 *             buildGraph(notes): GraphData  (links não resolvidos viram kind 'missing',
 *             etiquetas viram kind 'tag'; id de nota no gráfico = Note.id)
 * Graph.svelte ganha a prop onopen?: (id: string) => void  (toque sem arrastar).
 */
