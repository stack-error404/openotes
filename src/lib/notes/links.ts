import { parseAttachments } from '../attachments';
import type { GraphData, NoteLink, NoteNode } from '../graph/types';
import type { Note } from './types';

function stripCode(markdown: string): string {
  // Remove blocos ```...``` e código inline `...` para evitar falsos links/etiquetas.
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]+`/g, ' ');
}

const WIKILINK_RE = /\[\[([^\]\n]+)\]\]/g;
const TAG_RE = /(^|[\s([{"',;:!?])#([\p{L}\p{N}_/-]+)/gu;

/** Extrai títulos de [[links]] (incluindo [[Título|alias]] e [[Título#seção]]). */
export function parseLinks(body: string): string[] {
  const clean = stripCode(body);
  const result: string[] = [];
  const seen = new Set<string>();
  WIKILINK_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = WIKILINK_RE.exec(clean)) !== null) {
    const raw = match[1].split('|')[0].split('#')[0].trim();
    if (!raw) continue;
    const key = raw.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(raw);
  }
  return result;
}

/** Extrai etiquetas #tag (sem confundir com títulos Markdown ou código). */
export function parseTags(body: string): string[] {
  const clean = stripCode(body);
  const result: string[] = [];
  const seen = new Set<string>();
  TAG_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = TAG_RE.exec(clean)) !== null) {
    const tag = match[2].replace(/\/+$/, '').toLocaleLowerCase();
    if (!tag || /^\d+$/.test(tag)) continue;
    const normalized = `#${tag}`;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

/** Retorna notas ativas que apontam para a nota com o `id` informado. */
export function backlinks(notes: Note[], id: string): Note[] {
  const active = notes.filter((n) => !n.deletedAt);
  const target = active.find((n) => n.id === id);
  if (!target) return [];

  const targetTitle = target.title.trim().toLocaleLowerCase();
  return active.filter((note) => {
    if (note.id === id) return false;
    const links = parseLinks(note.body);
    return links.some((link) => {
      const key = link.toLocaleLowerCase();
      return key === targetTitle || link === id;
    });
  });
}

/** Constrói o GraphData a partir das notas (links ausentes = 'missing', etiquetas = 'tag'). */
export function buildGraph(notes: Note[]): GraphData {
  const active = notes.filter((n) => !n.deletedAt);
  const byTitle = new Map<string, Note>();
  const byId = new Map<string, Note>();
  const nodes: NoteNode[] = [];
  const links: NoteLink[] = [];
  const seenLinks = new Set<string>();
  const virtualIds = new Set<string>();

  for (const note of active) {
    byId.set(note.id, note);
    const titleKey = note.title.trim().toLocaleLowerCase();
    if (titleKey && !byTitle.has(titleKey)) {
      byTitle.set(titleKey, note);
    }
  }

  const addLink = (source: string, target: string) => {
    if (source === target) return;
    const key = source < target ? `${source}|${target}` : `${target}|${source}`;
    if (seenLinks.has(key)) return;
    seenLinks.add(key);
    links.push({ source, target });
  };

  for (const note of active) {
    const tags = parseTags(note.body);
    nodes.push({
      id: note.id,
      title: note.title,
      folder: note.folder,
      tags,
      kind: 'note',
    });

    // Links [[...]]
    const refs = parseLinks(note.body);
    for (const ref of refs) {
      const refKey = ref.toLocaleLowerCase();
      const target = byTitle.get(refKey) ?? byId.get(ref);
      if (target) {
        addLink(note.id, target.id);
      } else {
        const missingId = `missing:${refKey}`;
        if (!virtualIds.has(missingId)) {
          virtualIds.add(missingId);
          nodes.push({
            id: missingId,
            title: ref,
            folder: '',
            kind: 'missing',
          });
        }
        addLink(note.id, missingId);
      }
    }

    // Etiquetas #tag viram nós 'tag'
    for (const tag of tags) {
      const tagId = `tag:${tag}`;
      if (!virtualIds.has(tagId)) {
        virtualIds.add(tagId);
        nodes.push({
          id: tagId,
          title: tag,
          folder: '',
          tags: [tag],
          kind: 'tag',
        });
      }
      addLink(note.id, tagId);
    }

    // Anexos [nome](anexo:ID) viram nós 'attachment'
    const attachments = parseAttachments(note.body);
    for (const attachment of attachments) {
      const attachId = `attachment:${attachment.id}`;
      if (!virtualIds.has(attachId)) {
        virtualIds.add(attachId);
        nodes.push({
          id: attachId,
          title: attachment.name,
          folder: '',
          kind: 'attachment',
        });
      }
      addLink(note.id, attachId);
    }
  }

  return { nodes, links };
}
