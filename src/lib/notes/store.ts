import type { Note, NoteStore } from './types';

const DEFAULT_DB_NAME = 'openotes';
const STORE_NAME = 'notes';
const META_STORE_NAME = 'meta';
const DB_VERSION = 2;

export interface SyncMeta {
  /** Versão base conhecida do servidor (0 ou indefinido = ainda não enviado). */
  baseVersion?: number;
  /** Verdadeiro quando existe alteração local pendente de envio. */
  dirty?: boolean;
  /** Revisão local incremental para detectar edição durante o envio. */
  localRev?: number;
}

export interface StoredNote extends Note, SyncMeta {}

export interface RemoteNoteInput {
  id: string;
  title: string;
  folder: string;
  body: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
  version: number;
}

export interface ApplyRemoteResult {
  applied: boolean;
  conflictCreated: boolean;
  conflictNote?: StoredNote;
}

export interface LocalNoteStore extends NoteStore {
  /** Salva só se a nota ainda for a que o editor abriu; null = mudou ou foi excluída. */
  updateIfUnchanged(
    id: string,
    expected: Pick<Note, 'title' | 'folder' | 'body'>,
    patch: Pick<Note, 'title' | 'folder' | 'body'>,
  ): Promise<Note | null>;
  listAllRecords(): Promise<StoredNote[]>;
  getRecord(id: string): Promise<StoredNote | undefined>;
  countDirty(): Promise<number>;
  markPushedIfUnchanged(id: string, pushedRev: number, serverVersion: number): Promise<boolean>;
  applyRemoteRecord(
    remote: RemoteNoteInput,
    formatConflictTitle: (title: string) => string,
  ): Promise<ApplyRemoteResult>;
  getMeta(key: string): Promise<string | null>;
  setMeta(key: string, value: string | null): Promise<void>;
  clearAll(): Promise<void>;
}

/** Gera um ID único sem depender de crypto.randomUUID (compatível com HTTP na rede local). */
export function generateId(): string {
  const time = Date.now().toString(36);
  const randA = Math.floor(Math.random() * 0xffffffff).toString(36).padStart(7, '0');
  const randB = Math.floor(Math.random() * 0xffffffff).toString(36).padStart(7, '0');
  return `${time}-${randA}${randB}`;
}

function toNote(record: StoredNote): Note {
  const note: Note = {
    id: record.id,
    title: record.title,
    folder: record.folder,
    body: record.body,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
  if (record.deletedAt !== undefined) {
    note.deletedAt = record.deletedAt;
  }
  return note;
}

function sameContent(a: Note, b: RemoteNoteInput): boolean {
  return (
    a.title === b.title &&
    a.folder === b.folder &&
    a.body === b.body &&
    (a.deletedAt ?? null) === (b.deletedAt ?? null)
  );
}

function openDb(dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(META_STORE_NAME)) {
        db.createObjectStore(META_STORE_NAME, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Falha ao abrir IndexedDB'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Erro na transação do IndexedDB'));
    tx.onabort = () => reject(tx.error ?? new Error('Transação do IndexedDB abortada'));
  });
}

function reqPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Erro na operação do IndexedDB'));
  });
}

export function createNoteStore(dbName = DEFAULT_DB_NAME): LocalNoteStore {
  let dbPromise: Promise<IDBDatabase> | null = null;

  const getDb = () => {
    if (!dbPromise) {
      dbPromise = openDb(dbName);
    }
    return dbPromise;
  };

  return {
    async list(): Promise<Note[]> {
      const db = await getDb();
      const tx = db.transaction(STORE_NAME, 'readonly');
      const all = await reqPromise(tx.objectStore(STORE_NAME).getAll() as IDBRequest<StoredNote[]>);
      await txDone(tx);
      return all
        .filter((note) => !note.deletedAt)
        .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
        .map(toNote);
    },

    async get(id: string): Promise<Note | undefined> {
      const db = await getDb();
      const tx = db.transaction(STORE_NAME, 'readonly');
      const note = await reqPromise(
        tx.objectStore(STORE_NAME).get(id) as IDBRequest<StoredNote | undefined>,
      );
      await txDone(tx);
      if (!note || note.deletedAt) return undefined;
      return toNote(note);
    },

    async create(input: { title: string; folder?: string; body?: string }): Promise<Note> {
      const db = await getDb();
      const now = Date.now();
      const record: StoredNote = {
        id: generateId(),
        title: input.title,
        folder: input.folder ?? '',
        body: input.body ?? '',
        createdAt: now,
        updatedAt: now,
        baseVersion: 0,
        dirty: true,
        localRev: 1,
      };
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      await txDone(tx);
      return toNote(record);
    },

    async update(
      id: string,
      patch: Partial<Pick<Note, 'title' | 'folder' | 'body'>>,
    ): Promise<Note> {
      const db = await getDb();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const existing = await reqPromise(store.get(id) as IDBRequest<StoredNote | undefined>);
      if (!existing || existing.deletedAt) {
        tx.abort();
        throw new Error(`Nota não encontrada: ${id}`);
      }
      const updated: StoredNote = {
        ...existing,
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.folder !== undefined ? { folder: patch.folder } : {}),
        ...(patch.body !== undefined ? { body: patch.body } : {}),
        updatedAt: Math.max(Date.now(), existing.updatedAt + 1),
        dirty: true,
        localRev: (existing.localRev ?? 0) + 1,
      };
      store.put(updated);
      await txDone(tx);
      return toNote(updated);
    },

    async remove(id: string): Promise<void> {
      const db = await getDb();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const existing = await reqPromise(store.get(id) as IDBRequest<StoredNote | undefined>);
      if (existing && !existing.deletedAt) {
        const now = Math.max(Date.now(), existing.updatedAt + 1);
        store.put({
          ...existing,
          deletedAt: now,
          updatedAt: now,
          dirty: true,
          localRev: (existing.localRev ?? 0) + 1,
        });
      }
      await txDone(tx);
    },

    async updateIfUnchanged(id, expected, patch): Promise<Note | null> {
      const db = await getDb();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const existing = await reqPromise(store.get(id) as IDBRequest<StoredNote | undefined>);
      const same = (value: Pick<Note, 'title' | 'folder' | 'body'>) =>
        !!existing && existing.title === value.title && existing.folder === value.folder && existing.body === value.body;
      let result: Note | null = null;
      if (existing && !existing.deletedAt) {
        if (same(patch)) result = toNote(existing);
        else if (same(expected)) {
          const updated: StoredNote = {
            ...existing,
            title: patch.title,
            folder: patch.folder,
            body: patch.body,
            updatedAt: Math.max(Date.now(), existing.updatedAt + 1),
            dirty: true,
            localRev: (existing.localRev ?? 0) + 1,
          };
          store.put(updated);
          result = toNote(updated);
        }
      }
      await txDone(tx);
      return result;
    },

    async listAllRecords(): Promise<StoredNote[]> {
      const db = await getDb();
      const tx = db.transaction(STORE_NAME, 'readonly');
      const all = await reqPromise(tx.objectStore(STORE_NAME).getAll() as IDBRequest<StoredNote[]>);
      await txDone(tx);
      return all;
    },

    async getRecord(id: string): Promise<StoredNote | undefined> {
      const db = await getDb();
      const tx = db.transaction(STORE_NAME, 'readonly');
      const note = await reqPromise(
        tx.objectStore(STORE_NAME).get(id) as IDBRequest<StoredNote | undefined>,
      );
      await txDone(tx);
      return note;
    },

    async countDirty(): Promise<number> {
      const all = await this.listAllRecords();
      let count = 0;
      for (let i = 0; i < all.length; i++) {
        // Notas criadas antes da migração v2 têm baseVersion === undefined e dirty === undefined.
        if (all[i].dirty || all[i].baseVersion === undefined) count++;
      }
      return count;
    },

    async markPushedIfUnchanged(
      id: string,
      pushedRev: number,
      serverVersion: number,
    ): Promise<boolean> {
      const db = await getDb();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const existing = await reqPromise(store.get(id) as IDBRequest<StoredNote | undefined>);
      if (!existing) {
        await txDone(tx);
        return false;
      }

      const currentRev = existing.localRev ?? 0;
      const unchanged = currentRev === pushedRev;
      const updated: StoredNote = {
        ...existing,
        baseVersion: serverVersion,
        dirty: !unchanged,
      };
      store.put(updated);
      await txDone(tx);
      return unchanged;
    },

    async applyRemoteRecord(
      remote: RemoteNoteInput,
      formatConflictTitle: (title: string) => string,
    ): Promise<ApplyRemoteResult> {
      const db = await getDb();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const existing = await reqPromise(store.get(remote.id) as IDBRequest<StoredNote | undefined>);

      const remoteRecord: StoredNote = {
        id: remote.id,
        title: remote.title,
        folder: remote.folder,
        body: remote.body,
        createdAt: remote.createdAt,
        updatedAt: remote.updatedAt,
        ...(remote.deletedAt !== undefined ? { deletedAt: remote.deletedAt } : {}),
        baseVersion: remote.version,
        dirty: false,
        localRev: 0,
      };

      // Nota nova vinda do servidor.
      if (!existing) {
        store.put(remoteRecord);
        await txDone(tx);
        return { applied: true, conflictCreated: false };
      }

      const isDirty = Boolean(existing.dirty || existing.baseVersion === undefined);
      const baseVersion = existing.baseVersion ?? 0;

      // Local limpo: aplica versão remota se for mais nova ou diferente.
      if (!isDirty) {
        if (remote.version > baseVersion || !sameContent(existing, remote)) {
          store.put(remoteRecord);
          await txDone(tx);
          return { applied: true, conflictCreated: false };
        }
        await txDone(tx);
        return { applied: false, conflictCreated: false };
      }

      // Local sujo e servidor NÃO mudou desde a base conhecida -> mantém local para envio.
      if (baseVersion === remote.version) {
        await txDone(tx);
        return { applied: false, conflictCreated: false };
      }

      // Conteúdo idêntico em ambos os lados -> apenas atualiza a base e limpa o dirty.
      if (sameContent(existing, remote)) {
        store.put({
          ...existing,
          baseVersion: remote.version,
          dirty: false,
        });
        await txDone(tx);
        return { applied: false, conflictCreated: false };
      }

      // CONFLITO: servidor mudou e local também.
      // Mantém versão remota no ID original.
      store.put(remoteRecord);

      const localDeleted = existing.deletedAt !== undefined;
      const remoteDeleted = remote.deletedAt !== undefined;

      // Exclusão local + edição remota: preserva a edição remota sem duplicar nota apagada.
      // Ambos excluídos: aceita exclusão remota sem duplicar.
      if (localDeleted) {
        await txDone(tx);
        return { applied: true, conflictCreated: false };
      }

      // Edição local + (edição remota OU exclusão remota): cria cópia local de conflito.
      const now = Date.now();
      const conflictNote: StoredNote = {
        id: generateId(),
        title: formatConflictTitle(existing.title),
        folder: existing.folder,
        body: existing.body,
        createdAt: existing.createdAt,
        updatedAt: Math.max(now, existing.updatedAt),
        baseVersion: 0,
        dirty: true,
        localRev: 1,
      };
      // Se o remoto foi excluído, a cópia preserva o texto editado localmente.
      if (remoteDeleted || !localDeleted) {
        store.put(conflictNote);
      }

      await txDone(tx);
      return { applied: true, conflictCreated: true, conflictNote };
    },

    async getMeta(key: string): Promise<string | null> {
      const db = await getDb();
      const tx = db.transaction(META_STORE_NAME, 'readonly');
      const row = await reqPromise(
        tx.objectStore(META_STORE_NAME).get(key) as IDBRequest<{ key: string; value: string | null } | undefined>,
      );
      await txDone(tx);
      return row?.value ?? null;
    },

    async setMeta(key: string, value: string | null): Promise<void> {
      const db = await getDb();
      const tx = db.transaction(META_STORE_NAME, 'readwrite');
      tx.objectStore(META_STORE_NAME).put({ key, value });
      await txDone(tx);
    },

    async clearAll(): Promise<void> {
      const db = await getDb();
      const tx = db.transaction([STORE_NAME, META_STORE_NAME], 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.objectStore(META_STORE_NAME).clear();
      await txDone(tx);
    },
  };
}

export const noteStore: LocalNoteStore = createNoteStore();
