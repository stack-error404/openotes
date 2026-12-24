import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  noteStore as defaultNoteStore,
  type LocalNoteStore,
  type RemoteNoteInput,
  type StoredNote,
} from '../notes/store';
import type { SyncClient, SyncStatus } from './types';

const TABLE_NAME = 'openotes_notes';
const META_OWNER = 'ownerUserId';
const META_CURSOR = 'cursorSyncedAt';
const PAGE_SIZE = 200;
const OVERLAP_MS = 5_000;
const LOCAL_DEBOUNCE_MS = 1_200;
const PERIODIC_SYNC_MS = 60_000;

export interface SyncUser {
  id: string;
  email?: string;
}

export interface RemoteRow {
  user_id: string;
  id: string;
  title: string;
  folder: string;
  body: string;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  version: number;
  synced_at: string;
}

export type PushResult =
  | { kind: 'ok'; row: RemoteRow }
  | { kind: 'conflict' };

/** Abstração fina de backend para permitir testes com servidor em memória. */
export interface SyncBackend {
  getSessionUser(): Promise<SyncUser | null>;
  signIn(email: string, password: string): Promise<SyncUser>;
  signUp(email: string, password: string): Promise<SyncUser | null>;
  signOut(): Promise<void>;
  pullPage(
    userId: string,
    sinceIso: string | null,
    from: number,
    to: number,
  ): Promise<RemoteRow[]>;
  fetchOne(userId: string, id: string): Promise<RemoteRow | null>;
  insertNote(userId: string, note: StoredNote): Promise<PushResult>;
  updateNoteIfVersion(
    userId: string,
    note: StoredNote,
    expectedVersion: number,
  ): Promise<PushResult>;
}

export function formatConflictTitle(title: string, timestamp = Date.now()): string {
  const d = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `${title} (conflito ${stamp})`;
}

function rowToRemoteInput(row: RemoteRow): RemoteNoteInput {
  return {
    id: row.id,
    title: row.title,
    folder: row.folder,
    body: row.body,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    ...(row.deleted_at !== null && row.deleted_at !== undefined
      ? { deletedAt: Number(row.deleted_at) }
      : {}),
    version: Number(row.version),
  };
}

function isNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /failed to fetch|network|offline|load failed|fetch/i.test(msg);
}

function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return 'Erro ao sincronizar.';
}

function createSupabaseBackend(supabase: SupabaseClient): SyncBackend {
  return {
    async getSessionUser(): Promise<SyncUser | null> {
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      const user = data.session?.user;
      return user ? { id: user.id, email: user.email } : null;
    },

    async signIn(email: string, password: string): Promise<SyncUser> {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      if (!data.user) throw new Error('Não foi possível entrar.');
      return { id: data.user.id, email: data.user.email };
    },

    async signUp(email: string, password: string): Promise<SyncUser | null> {
      const { data, error } = await supabase.auth.signUp({ email, password });
      if (error) throw error;
      if (!data.session?.user) return null;
      return { id: data.session.user.id, email: data.session.user.email };
    },

    async signOut(): Promise<void> {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
    },

    async pullPage(userId, sinceIso, from, to): Promise<RemoteRow[]> {
      let query = supabase
        .from(TABLE_NAME)
        .select('*')
        .eq('user_id', userId)
        .order('synced_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to);

      if (sinceIso) {
        query = query.gte('synced_at', sinceIso);
      }

      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []) as RemoteRow[];
    },

    async fetchOne(userId, id): Promise<RemoteRow | null> {
      const { data, error } = await supabase
        .from(TABLE_NAME)
        .select('*')
        .eq('user_id', userId)
        .eq('id', id)
        .maybeSingle();
      if (error) throw error;
      return (data as RemoteRow | null) ?? null;
    },

    async insertNote(userId, note): Promise<PushResult> {
      const payload = {
        user_id: userId,
        id: note.id,
        title: note.title,
        folder: note.folder,
        body: note.body,
        created_at: note.createdAt,
        updated_at: note.updatedAt,
        deleted_at: note.deletedAt ?? null,
      };
      const { data, error } = await supabase
        .from(TABLE_NAME)
        .insert(payload)
        .select('*')
        .single();

      if (error) {
        // 23505 = conflito de chave primária (nota já existe no servidor).
        if (error.code === '23505') return { kind: 'conflict' };
        throw error;
      }
      return { kind: 'ok', row: data as RemoteRow };
    },

    async updateNoteIfVersion(userId, note, expectedVersion): Promise<PushResult> {
      const payload = {
        title: note.title,
        folder: note.folder,
        body: note.body,
        updated_at: note.updatedAt,
        deleted_at: note.deletedAt ?? null,
      };
      const { data, error } = await supabase
        .from(TABLE_NAME)
        .update(payload)
        .eq('user_id', userId)
        .eq('id', note.id)
        .eq('version', expectedVersion)
        .select('*');

      if (error) throw error;
      const rows = (data ?? []) as RemoteRow[];
      if (rows.length === 0) return { kind: 'conflict' };
      return { kind: 'ok', row: rows[0] };
    },
  };
}

export interface AttachmentSyncAdapter {
  countPending(): Promise<number>;
  uploadPending(): Promise<void>;
}

export interface CreateSyncClientOptions {
  store: LocalNoteStore;
  backend: SyncBackend | null;
  attachments?: AttachmentSyncAdapter;
  debounceMs?: number;
  periodicMs?: number;
  enableBrowserListeners?: boolean;
  isOnline?: () => boolean;
}

export function createSyncClient(options: CreateSyncClientOptions): SyncClient {
  const {
    store,
    backend,
    attachments,
    debounceMs = LOCAL_DEBOUNCE_MS,
    periodicMs = PERIODIC_SYNC_MS,
    enableBrowserListeners = false,
    isOnline = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
  } = options;

  let status: SyncStatus = {
    state: 'signed-out',
    pending: 0,
    conflicts: 0,
    ...(backend ? {} : { message: 'Sincronização desativada (configure .env.local).' }),
  };

  const listeners = new Set<(s: SyncStatus) => void>();
  const remoteListeners = new Set<() => void>();
  let currentSync: Promise<void> | null = null;
  let rerunRequested = false;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let periodicTimer: ReturnType<typeof setInterval> | null = null;

  const emitStatus = (patch: Partial<SyncStatus>) => {
    status = { ...status, ...patch };
    for (const listener of listeners) listener(status);
  };

  const emitRemoteChange = () => {
    for (const listener of remoteListeners) listener();
  };

  const countAllPending = async (): Promise<number> => {
    const notesPending = await store.countDirty();
    if (!attachments) return notesPending;
    try {
      const attachPending = await attachments.countPending();
      return notesPending + attachPending;
    } catch {
      return notesPending;
    }
  };

  const refreshPending = async () => {
    try {
      const pending = await countAllPending();
      emitStatus({ pending });
    } catch {
      // Ignora erro transitório ao ler contagem pendente.
    }
  };

  const ensureAccountIsolation = async (userId: string): Promise<boolean> => {
    const owner = await store.getMeta(META_OWNER);
    if (!owner) {
      await store.setMeta(META_OWNER, userId);
      return true;
    }
    if (owner === userId) return true;

    // Outro usuário entrou neste aparelho: nunca misture dados entre contas.
    const pending = await countAllPending();
    if (pending > 0) {
      emitStatus({
        state: 'error',
        pending,
        message: 'Há alterações locais não sincronizadas de outra conta. Entre na conta anterior antes de trocar.',
      });
      return false;
    }

    await store.clearAll();
    await store.setMeta(META_OWNER, userId);
    emitRemoteChange();
    return true;
  };

  const pullAll = async (userId: string): Promise<{ changed: boolean; conflicts: number }> => {
    const cursorRaw = await store.getMeta(META_CURSOR);
    const cursorMs = cursorRaw ? Date.parse(cursorRaw) : NaN;
    const sinceIso = Number.isFinite(cursorMs)
      ? new Date(Math.max(0, cursorMs - OVERLAP_MS)).toISOString()
      : null;

    let offset = 0;
    let maxSyncedAt = cursorRaw ?? null;
    let maxSyncedMs = Number.isFinite(cursorMs) ? cursorMs : -Infinity;
    let changed = false;
    let conflicts = 0;

    while (true) {
      const page = await backend!.pullPage(userId, sinceIso, offset, offset + PAGE_SIZE - 1);
      for (let i = 0; i < page.length; i++) {
        const row = page[i];
        const res = await store.applyRemoteRecord(rowToRemoteInput(row), formatConflictTitle);
        if (res.applied) changed = true;
        if (res.conflictCreated) conflicts++;

        const rowMs = Date.parse(row.synced_at);
        if (Number.isFinite(rowMs) && rowMs > maxSyncedMs) {
          maxSyncedMs = rowMs;
          maxSyncedAt = row.synced_at;
        }
      }

      if (page.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;
    }

    if (maxSyncedAt && maxSyncedAt !== cursorRaw) {
      await store.setMeta(META_CURSOR, maxSyncedAt);
    }

    return { changed, conflicts };
  };

  const pushDirty = async (userId: string): Promise<{ changed: boolean; conflicts: number }> => {
    let changed = false;
    let conflicts = 0;

    // Até 2 passes para já enviar eventuais cópias de conflito criadas no 1º passe.
    for (let pass = 0; pass < 2; pass++) {
      const all = await store.listAllRecords();
      const dirtyNotes = all.filter((n) => n.dirty || n.baseVersion === undefined);
      if (dirtyNotes.length === 0) break;

      let createdConflict = false;
      for (let i = 0; i < dirtyNotes.length; i++) {
        const note = dirtyNotes[i];
        const pushedRev = note.localRev ?? 0;
        const baseVersion = note.baseVersion ?? 0;

        const result =
          baseVersion <= 0
            ? await backend!.insertNote(userId, note)
            : await backend!.updateNoteIfVersion(userId, note, baseVersion);

        if (result.kind === 'ok') {
          await store.markPushedIfUnchanged(note.id, pushedRev, Number(result.row.version));
        } else {
          const remote = await backend!.fetchOne(userId, note.id);
          if (remote) {
            const res = await store.applyRemoteRecord(
              rowToRemoteInput(remote),
              formatConflictTitle,
            );
            if (res.applied) changed = true;
            if (res.conflictCreated) {
              conflicts++;
              createdConflict = true;
            }
          }
        }
      }

      if (!createdConflict) break;
    }

    return { changed, conflicts };
  };

  const runSync = async (): Promise<void> => {
    if (!backend) {
      await refreshPending();
      return;
    }

    if (!isOnline()) {
      const pending = await countAllPending();
      emitStatus({ state: 'offline', pending, message: 'Sem conexão. Alterações salvas localmente.' });
      return;
    }

    let user: SyncUser | null = null;
    try {
      user = await backend.getSessionUser();
    } catch (err) {
      const pending = await countAllPending();
      emitStatus({
        state: isNetworkError(err) ? 'offline' : 'error',
        pending,
        message: isNetworkError(err) ? 'Sem conexão.' : errorMessage(err),
      });
      return;
    }

    if (!user) {
      const pending = await countAllPending();
      emitStatus({ state: 'signed-out', email: undefined, pending, message: undefined });
      return;
    }

    emitStatus({ state: 'syncing', email: user.email, message: undefined });

    try {
      const okAccount = await ensureAccountIsolation(user.id);
      if (!okAccount) return;

      // Envia anexos pendentes antes das notas; falha de anexo não impede as notas.
      if (attachments) {
        try {
          await attachments.uploadPending();
        } catch {
          // Falha individual ou de Storage não bloqueia o envio das notas.
        }
      }

      const pulled = await pullAll(user.id);
      const pushed = await pushDirty(user.id);

      const notesPending = await store.countDirty();
      const pending = await countAllPending();
      const totalConflicts = pulled.conflicts + pushed.conflicts;

      if (pulled.changed || pushed.changed) {
        emitRemoteChange();
      }

      emitStatus({
        state: notesPending > 0 ? 'syncing' : 'synced',
        email: user.email,
        pending,
        lastSyncAt: Date.now(),
        conflicts: totalConflicts,
        message:
          totalConflicts > 0
            ? `${totalConflicts} ${totalConflicts === 1 ? 'cópia de conflito criada' : 'cópias de conflito criadas'}.`
            : undefined,
      });

      if (notesPending > 0) {
        rerunRequested = true;
      }
    } catch (err) {
      const pending = await countAllPending();
      emitStatus({
        state: isNetworkError(err) ? 'offline' : 'error',
        email: user.email,
        pending,
        message: isNetworkError(err) ? 'Sem conexão. Alterações salvas localmente.' : errorMessage(err),
      });
    }
  };

  const syncNow = (): Promise<void> => {
    if (!backend) return refreshPending();
    if (currentSync) {
      rerunRequested = true;
      return currentSync;
    }

    currentSync = (async () => {
      do {
        rerunRequested = false;
        await runSync();
      } while (rerunRequested);
    })().finally(() => {
      currentSync = null;
    });

    return currentSync;
  };

  const notifyLocalChange = () => {
    void refreshPending();
    if (!backend) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void syncNow();
    }, debounceMs);
  };

  if (enableBrowserListeners && backend && typeof window !== 'undefined') {
    window.addEventListener('online', () => {
      void syncNow();
    });
    window.addEventListener('offline', () => {
      void refreshPending().then(() => {
        emitStatus({ state: 'offline', message: 'Sem conexão. Alterações salvas localmente.' });
      });
    });
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          void syncNow();
        }
      });
    }
    if (periodicMs > 0) {
      periodicTimer = setInterval(() => {
        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
          void syncNow();
        }
      }, periodicMs);
    }
    void syncNow();
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      listener(status);
      return () => {
        listeners.delete(listener);
      };
    },

    onRemoteChange(listener) {
      remoteListeners.add(listener);
      return () => {
        remoteListeners.delete(listener);
      };
    },

    async signIn(email: string, password: string) {
      if (!backend) return;
      const user = await backend.signIn(email, password);
      emitStatus({ email: user.email, message: undefined });
      await syncNow();
    },

    async signUp(email: string, password: string) {
      if (!backend) return;
      const user = await backend.signUp(email, password);
      if (!user) {
        emitStatus({
          state: 'signed-out',
          email,
          message: 'Conta criada. Confirme o e-mail para sincronizar.',
        });
        return;
      }
      emitStatus({ email: user.email, message: undefined });
      await syncNow();
    },

    async signOut() {
      if (!backend) return;
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      await backend.signOut();
      const pending = await store.countDirty();
      emitStatus({
        state: 'signed-out',
        email: undefined,
        pending,
        conflicts: 0,
        message: undefined,
      });
    },

    syncNow,
    notifyLocalChange,
  };
}

let sharedSupabaseClient: SupabaseClient | null = null;

/** Reaproveita o mesmo cliente Supabase/GoTrue para anexos (evita segundo GoTrue). */
export function getSupabaseClient(): SupabaseClient | null {
  return sharedSupabaseClient;
}

function createConfiguredBackend(): SyncBackend | null {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  if (env?.MODE === 'test') return null;
  const url = env?.VITE_SUPABASE_URL?.trim();
  const key = env?.VITE_SUPABASE_ANON_KEY?.trim();
  if (!url || !key) return null;

  sharedSupabaseClient = createClient(url, key, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      flowType: 'implicit',
    },
  });

  return createSupabaseBackend(sharedSupabaseClient);
}

const lazyAttachments: AttachmentSyncAdapter = {
  async countPending() {
    const mod = await import('../attachments');
    return mod.attachmentStore.countPending();
  },
  async uploadPending() {
    const mod = await import('../attachments');
    return mod.attachmentStore.uploadPending();
  },
};

export const syncClient: SyncClient = createSyncClient({
  store: defaultNoteStore,
  backend: createConfiguredBackend(),
  attachments: lazyAttachments,
  enableBrowserListeners: true,
});
