import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { createNoteStore, type StoredNote } from '../notes/store';
import {
  createSyncClient,
  type PushResult,
  type RemoteRow,
  type SyncBackend,
  type SyncUser,
} from './index';
import type { SyncStatus } from './types';

class FakeServer {
  private rows = new Map<string, RemoteRow>();
  private clock = Date.parse('2026-12-24T12:00:00.000Z');
  user: SyncUser | null = { id: 'user-a', email: 'a@example.com' };
  onBeforeUpdate?: (userId: string, note: StoredNote) => void;

  private key(userId: string, id: string) {
    return `${userId}::${id}`;
  }

  private tickIso(): string {
    this.clock += 1000;
    return new Date(this.clock).toISOString();
  }

  seed(userId: string, partial: Omit<RemoteRow, 'user_id' | 'version' | 'synced_at'> & { version?: number }) {
    const row: RemoteRow = {
      user_id: userId,
      id: partial.id,
      title: partial.title,
      folder: partial.folder,
      body: partial.body,
      created_at: partial.created_at,
      updated_at: partial.updated_at,
      deleted_at: partial.deleted_at,
      version: partial.version ?? 1,
      synced_at: this.tickIso(),
    };
    this.rows.set(this.key(userId, partial.id), row);
    return row;
  }

  getRow(userId: string, id: string): RemoteRow | undefined {
    return this.rows.get(this.key(userId, id));
  }

  listUserRows(userId: string): RemoteRow[] {
    return Array.from(this.rows.values()).filter((r) => r.user_id === userId);
  }

  toBackend(): SyncBackend {
    return {
      getSessionUser: async () => this.user,
      signIn: async (email) => {
        this.user = { id: email.startsWith('b') ? 'user-b' : 'user-a', email };
        return this.user;
      },
      signUp: async (email) => {
        this.user = { id: email.startsWith('b') ? 'user-b' : 'user-a', email };
        return this.user;
      },
      signOut: async () => {
        this.user = null;
      },
      pullPage: async (userId, sinceIso, from, to) => {
        const sinceMs = sinceIso ? Date.parse(sinceIso) : -Infinity;
        return Array.from(this.rows.values())
          .filter((r) => r.user_id === userId && Date.parse(r.synced_at) >= sinceMs)
          .sort((a, b) => Date.parse(a.synced_at) - Date.parse(b.synced_at) || a.id.localeCompare(b.id))
          .slice(from, to + 1);
      },
      fetchOne: async (userId, id) => this.rows.get(this.key(userId, id)) ?? null,
      insertNote: async (userId, note): Promise<PushResult> => {
        const k = this.key(userId, note.id);
        if (this.rows.has(k)) return { kind: 'conflict' };
        const row: RemoteRow = {
          user_id: userId,
          id: note.id,
          title: note.title,
          folder: note.folder,
          body: note.body,
          created_at: note.createdAt,
          updated_at: note.updatedAt,
          deleted_at: note.deletedAt ?? null,
          version: 1,
          synced_at: this.tickIso(),
        };
        this.rows.set(k, row);
        return { kind: 'ok', row };
      },
      updateNoteIfVersion: async (userId, note, expectedVersion): Promise<PushResult> => {
        this.onBeforeUpdate?.(userId, note);
        const k = this.key(userId, note.id);
        const existing = this.rows.get(k);
        if (!existing || existing.version !== expectedVersion) return { kind: 'conflict' };
        const updated: RemoteRow = {
          ...existing,
          title: note.title,
          folder: note.folder,
          body: note.body,
          updated_at: note.updatedAt,
          deleted_at: note.deletedAt ?? null,
          version: existing.version + 1,
          synced_at: this.tickIso(),
        };
        this.rows.set(k, updated);
        return { kind: 'ok', row: updated };
      },
    };
  }
}

let dbSeq = 0;
function freshStore() {
  return createNoteStore(`openotes-sync-test-${Date.now()}-${++dbSeq}`);
}

describe('syncClient', () => {
  it('fica inerte sem backend configurado (.env.local ausente)', async () => {
    const store = freshStore();
    await store.create({ title: 'Local' });
    const client = createSyncClient({ store, backend: null });

    let latest: SyncStatus | undefined;
    client.subscribe((s) => (latest = s));
    await client.syncNow();

    expect(latest?.state).toBe('signed-out');
    expect(latest?.pending).toBe(1);
    expect(latest?.message).toMatch(/desativada/i);
  });

  it('envia notas locais novas e puxa notas remotas', async () => {
    const server = new FakeServer();
    server.seed('user-a', {
      id: 'remote-1',
      title: 'Remota',
      folder: 'estudos',
      body: 'Do servidor',
      created_at: 100,
      updated_at: 100,
      deleted_at: null,
    });

    const store = freshStore();
    const local = await store.create({ title: 'Local', body: 'Do aparelho' });
    const client = createSyncClient({ store, backend: server.toBackend() });

    let remoteChanges = 0;
    client.onRemoteChange(() => remoteChanges++);

    await client.syncNow();

    expect(remoteChanges).toBe(1);
    expect(server.getRow('user-a', local.id)?.title).toBe('Local');
    expect((await store.get('remote-1'))?.title).toBe('Remota');
    expect(await store.countDirty()).toBe(0);
  });

  it('em conflito de edição mantém remota no id original e cria cópia local', async () => {
    const server = new FakeServer();
    const store = freshStore();
    const note = await store.create({ title: 'Plano', body: 'v1' });
    const client = createSyncClient({ store, backend: server.toBackend() });

    await client.syncNow();
    expect(await store.countDirty()).toBe(0);

    // Servidor avança para v2.
    server.seed('user-a', {
      id: note.id,
      title: 'Plano',
      folder: '',
      body: 'v2 remota',
      created_at: note.createdAt,
      updated_at: note.updatedAt + 100,
      deleted_at: null,
      version: 2,
    });

    // Local também edita a mesma nota.
    await store.update(note.id, { body: 'v2 local' });

    let latest: SyncStatus | undefined;
    client.subscribe((s) => (latest = s));
    await client.syncNow();

    const all = await store.list();
    expect(all).toHaveLength(2);
    expect((await store.get(note.id))?.body).toBe('v2 remota');

    const copy = all.find((n) => n.id !== note.id)!;
    expect(copy.title).toMatch(/^Plano \(conflito \d{4}-\d{2}-\d{2} \d{2}:\d{2}\)$/);
    expect(copy.body).toBe('v2 local');
    expect(latest?.conflicts).toBe(1);
    // Cópia de conflito também já foi enviada ao servidor.
    expect(server.getRow('user-a', copy.id)?.body).toBe('v2 local');
  });

  it('preserva edição local quando o servidor excluiu a nota', async () => {
    const server = new FakeServer();
    const store = freshStore();
    const note = await store.create({ title: 'Rascunho', body: 'original' });
    const client = createSyncClient({ store, backend: server.toBackend() });
    await client.syncNow();

    // Servidor excluiu (v2).
    server.seed('user-a', {
      id: note.id,
      title: 'Rascunho',
      folder: '',
      body: 'original',
      created_at: note.createdAt,
      updated_at: note.updatedAt + 50,
      deleted_at: note.updatedAt + 50,
      version: 2,
    });

    // Local editou.
    await store.update(note.id, { body: 'edição valiosa' });
    await client.syncNow();

    const active = await store.list();
    expect(active).toHaveLength(1);
    expect(active[0].body).toBe('edição valiosa');
    expect(active[0].title).toMatch(/\(conflito /);
  });

  it('mantém a nota suja se editada durante o envio em andamento', async () => {
    const server = new FakeServer();
    const store = freshStore();
    const note = await store.create({ title: 'Viva', body: 'v1' });
    const client = createSyncClient({ store, backend: server.toBackend() });
    await client.syncNow();

    await store.update(note.id, { body: 'v2' });

    // Simula edição feita pelo usuário exatamente enquanto o push de v2 está indo para o servidor.
    let editedDuringPush = false;
    server.onBeforeUpdate = (_uid, pushing) => {
      if (!editedDuringPush && pushing.id === note.id) {
        editedDuringPush = true;
        void store.update(note.id, { body: 'v3 durante envio' });
      }
    };

    await client.syncNow();

    // Garante que v3 também acabou chegando ao servidor e nada foi perdido.
    expect(server.getRow('user-a', note.id)?.body).toBe('v3 durante envio');
    expect((await store.get(note.id))?.body).toBe('v3 durante envio');
    expect(await store.countDirty()).toBe(0);
  });

  it('não mistura dados entre contas diferentes se houver alteração pendente', async () => {
    const server = new FakeServer();
    const store = freshStore();
    const client = createSyncClient({ store, backend: server.toBackend() });

    await store.create({ title: 'Nota de A', body: 'segredo' });
    await client.syncNow();
    await store.create({ title: 'Pendência de A', body: 'offline' });
    await client.signOut();

    let latest: SyncStatus | undefined;
    client.subscribe((s) => (latest = s));
    await client.signIn('b@example.com', '123456');

    expect(latest?.state).toBe('error');
    expect(latest?.message).toMatch(/outra conta/i);
    // Servidor de user-b não recebeu nenhuma nota de user-a.
    expect(server.listUserRows('user-b')).toHaveLength(0);
  });

  it('pagina corretamente no pull incremental', async () => {
    const server = new FakeServer();
    for (let i = 0; i < 230; i++) {
      server.seed('user-a', {
        id: `p-${i}`,
        title: `Nota ${i}`,
        folder: '',
        body: '',
        created_at: i,
        updated_at: i,
        deleted_at: null,
      });
    }

    const store = freshStore();
    const client = createSyncClient({ store, backend: server.toBackend() });
    await client.syncNow();

    expect(await store.list()).toHaveLength(230);
  });

  it('envia anexos antes das notas, soma pendentes e não bloqueia notas se anexo falhar', async () => {
    const server = new FakeServer();
    const store = freshStore();
    const note = await store.create({ title: 'Com anexo', body: 'ok' });

    const order: string[] = [];
    let attachPending = 2;
    const origInsert = server.toBackend();
    const backend: SyncBackend = {
      ...origInsert,
      insertNote: async (uid, n) => {
        order.push('note');
        return origInsert.insertNote(uid, n);
      },
    };

    const client = createSyncClient({
      store,
      backend,
      attachments: {
        countPending: async () => attachPending,
        uploadPending: async () => {
          order.push('attachment');
          throw new Error('Storage indisponível');
        },
      },
    });

    let latest: SyncStatus | undefined;
    client.subscribe((s) => (latest = s));
    await client.syncNow();

    expect(order).toEqual(['attachment', 'note']);
    expect(server.getRow('user-a', note.id)?.title).toBe('Com anexo');
    expect(latest?.pending).toBe(2);
    expect(latest?.state).toBe('synced');
  });
});
