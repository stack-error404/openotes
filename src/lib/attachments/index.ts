import { generateId } from '../notes/store';
import { getSupabaseClient } from '../sync';
import type { AttachmentRef, AttachmentStore } from './types';

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB
const DEFAULT_DB_NAME = 'openotes-attachments';
const FILES_STORE = 'files';
const META_STORE = 'meta';
const DB_VERSION = 1;
const BUCKET_NAME = 'openotes';
const META_OWNER = 'ownerUserId';

export interface AttachmentRecord {
  id: string;
  name: string;
  type: string;
  size: number;
  blob: Blob;
  uploaded: boolean;
  createdAt: number;
}

export type UploadAttachmentResult = 'uploaded' | 'already-exists';

export interface AttachmentStorageBackend {
  getUserId(): Promise<string | null>;
  upload(path: string, blob: Blob, contentType: string): Promise<UploadAttachmentResult>;
  download(path: string): Promise<Blob | null>;
}

const ATTACHMENT_RE = /!?\[([^\]\n]*)\]\(anexo:([^)\s]+)\)/g;

function stripCode(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]+`/g, ' ');
}

/** Formata a referência de anexo para inserção no Markdown. */
export function attachmentMarkdown(ref: AttachmentRef): string {
  // Colchetes e quebras de linha no nome quebrariam a referência.
  const name = ref.name.replace(/\[/g, '(').replace(/\]/g, ')').replace(/[\r\n`]/g, ' ');
  return `[${name}](anexo:${ref.id})`;
}

/** Extrai referências [nome.ext](anexo:ID) do corpo Markdown. */
export function parseAttachments(body: string): AttachmentRef[] {
  const clean = stripCode(body);
  const refs: AttachmentRef[] = [];
  const seen = new Set<string>();
  ATTACHMENT_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = ATTACHMENT_RE.exec(clean)) !== null) {
    const id = match[2].trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = match[1].trim() || id;
    refs.push({ id, name });
  }
  return refs;
}

function isAlreadyExistsError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { statusCode?: string | number; status?: number; message?: string };
  if (e.status === 409 || String(e.statusCode) === '409') return true;
  if (typeof e.message === 'string' && /already exists|duplicate|resource already/i.test(e.message)) {
    return true;
  }
  return false;
}

function openDb(dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(FILES_STORE)) {
        db.createObjectStore(FILES_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Falha ao abrir banco de anexos'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Erro na transação de anexos'));
    tx.onabort = () => reject(tx.error ?? new Error('Transação de anexos abortada'));
  });
}

function reqPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Erro na operação de anexos'));
  });
}

function createSupabaseStorageBackend(): AttachmentStorageBackend {
  return {
    async getUserId(): Promise<string | null> {
      const client = getSupabaseClient();
      if (!client) return null;
      const { data, error } = await client.auth.getSession();
      if (error) return null;
      return data.session?.user?.id ?? null;
    },

    async upload(path: string, blob: Blob, contentType: string): Promise<UploadAttachmentResult> {
      const client = getSupabaseClient();
      if (!client) throw new Error('Sincronização desativada.');
      const { error } = await client.storage.from(BUCKET_NAME).upload(path, blob, {
        upsert: false,
        contentType: contentType || 'application/octet-stream',
      });
      if (error) {
        if (isAlreadyExistsError(error)) return 'already-exists';
        throw error;
      }
      return 'uploaded';
    },

    async download(path: string): Promise<Blob | null> {
      const client = getSupabaseClient();
      if (!client) return null;
      const { data, error } = await client.storage.from(BUCKET_NAME).download(path);
      if (error || !data) return null;
      return data;
    },
  };
}

export interface CreateAttachmentStoreOptions {
  dbName?: string;
  backend?: AttachmentStorageBackend;
}

export function createAttachmentStore(
  options: CreateAttachmentStoreOptions = {},
): AttachmentStore {
  const dbName = options.dbName ?? DEFAULT_DB_NAME;
  const backend = options.backend ?? createSupabaseStorageBackend();
  let dbPromise: Promise<IDBDatabase> | null = null;

  const getDb = () => {
    if (!dbPromise) {
      dbPromise = openDb(dbName);
    }
    return dbPromise;
  };

  const getMeta = async (key: string): Promise<string | null> => {
    const db = await getDb();
    const tx = db.transaction(META_STORE, 'readonly');
    const row = await reqPromise(
      tx.objectStore(META_STORE).get(key) as IDBRequest<{ key: string; value: string | null } | undefined>,
    );
    await txDone(tx);
    return row?.value ?? null;
  };

  const setMeta = async (key: string, value: string | null): Promise<void> => {
    const db = await getDb();
    const tx = db.transaction(META_STORE, 'readwrite');
    tx.objectStore(META_STORE).put({ key, value });
    await txDone(tx);
  };

  const listAll = async (): Promise<AttachmentRecord[]> => {
    const db = await getDb();
    const tx = db.transaction(FILES_STORE, 'readonly');
    const all = await reqPromise(tx.objectStore(FILES_STORE).getAll() as IDBRequest<AttachmentRecord[]>);
    await txDone(tx);
    return all;
  };

  const getRecord = async (id: string): Promise<AttachmentRecord | undefined> => {
    const db = await getDb();
    const tx = db.transaction(FILES_STORE, 'readonly');
    const rec = await reqPromise(
      tx.objectStore(FILES_STORE).get(id) as IDBRequest<AttachmentRecord | undefined>,
    );
    await txDone(tx);
    return rec;
  };

  const putRecord = async (record: AttachmentRecord): Promise<void> => {
    const db = await getDb();
    const tx = db.transaction(FILES_STORE, 'readwrite');
    tx.objectStore(FILES_STORE).put(record);
    await txDone(tx);
  };

  const clearCache = async (): Promise<void> => {
    const db = await getDb();
    const tx = db.transaction([FILES_STORE, META_STORE], 'readwrite');
    tx.objectStore(FILES_STORE).clear();
    tx.objectStore(META_STORE).clear();
    await txDone(tx);
  };

  const ensureAccountIsolation = async (userId: string): Promise<boolean> => {
    const owner = await getMeta(META_OWNER);
    if (!owner) {
      await setMeta(META_OWNER, userId);
      return true;
    }
    if (owner === userId) return true;

    const all = await listAll();
    const hasPending = all.some((rec) => !rec.uploaded);
    if (hasPending) {
      // Nunca envia anexos pendentes de outra conta nem os apaga.
      return false;
    }

    await clearCache();
    await setMeta(META_OWNER, userId);
    return true;
  };

  return {
    async add(file: File): Promise<AttachmentRef> {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        throw new Error('O anexo excede o limite de 10 MB.');
      }

      const id = generateId();
      const record: AttachmentRecord = {
        id,
        name: file.name,
        type: file.type || 'application/octet-stream',
        size: file.size,
        blob: file,
        uploaded: false,
        createdAt: Date.now(),
      };
      await putRecord(record);
      return { id, name: file.name };
    },

    async get(id: string): Promise<Blob | undefined> {
      const local = await getRecord(id);
      if (local) return local.blob;

      const userId = await backend.getUserId();
      if (!userId) return undefined;

      const ok = await ensureAccountIsolation(userId);
      if (!ok) return undefined;

      const path = `${userId}/${id}`;
      const downloaded = await backend.download(path);
      if (!downloaded) return undefined;

      await putRecord({
        id,
        name: id,
        type: downloaded.type || 'application/octet-stream',
        size: downloaded.size,
        blob: downloaded,
        uploaded: true,
        createdAt: Date.now(),
      });
      return downloaded;
    },

    async countPending(): Promise<number> {
      const all = await listAll();
      let count = 0;
      for (let i = 0; i < all.length; i++) {
        if (!all[i].uploaded) count++;
      }
      return count;
    },

    async uploadPending(): Promise<void> {
      const userId = await backend.getUserId();
      if (!userId) return;

      const ok = await ensureAccountIsolation(userId);
      if (!ok) return;

      const all = await listAll();
      for (let i = 0; i < all.length; i++) {
        const rec = all[i];
        if (rec.uploaded) continue;
        const path = `${userId}/${rec.id}`;
        try {
          await backend.upload(path, rec.blob, rec.type);
          await putRecord({ ...rec, uploaded: true });
        } catch {
          // Mantém pendente para a próxima tentativa; nunca apaga nem bloqueia notas.
        }
      }
    },
  };
}

export const attachmentStore: AttachmentStore = createAttachmentStore();
