import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  attachmentMarkdown,
  createAttachmentStore,
  MAX_ATTACHMENT_BYTES,
  parseAttachments,
  type AttachmentStorageBackend,
  type UploadAttachmentResult,
} from './index';

class FakeStorage implements AttachmentStorageBackend {
  userId: string | null = 'user-a';
  files = new Map<string, Blob>();
  failNext = false;
  alreadyExistsIds = new Set<string>();

  async getUserId(): Promise<string | null> {
    return this.userId;
  }

  async upload(path: string, blob: Blob): Promise<UploadAttachmentResult> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('Falha de rede simulada');
    }
    if (this.alreadyExistsIds.has(path) || this.files.has(path)) {
      return 'already-exists';
    }
    this.files.set(path, blob);
    return 'uploaded';
  }

  async download(path: string): Promise<Blob | null> {
    return this.files.get(path) ?? null;
  }
}

let dbSeq = 0;
function freshStore(storage: FakeStorage) {
  return createAttachmentStore({
    dbName: `openotes-attach-test-${Date.now()}-${++dbSeq}`,
    backend: storage,
  });
}

describe('parseAttachments / attachmentMarkdown', () => {
  it('formata e extrai referências ignorando código e duplicatas', () => {
    const md = `${attachmentMarkdown({ id: 'abc', name: 'foto.png' })} e [copia](anexo:abc) e \`[nao](anexo:xyz)\``;
    expect(parseAttachments(md)).toEqual([{ id: 'abc', name: 'foto.png' }]);
  });
});

describe('attachmentStore', () => {
  it('salva localmente, envia ao Storage e trata já existente como sucesso', async () => {
    const storage = new FakeStorage();
    const store = freshStore(storage);

    const file = new File(['ola mundo'], 'doc.txt', { type: 'text/plain' });
    const ref = await store.add(file);

    expect(await store.countPending()).toBe(1);
    expect(await (await store.get(ref.id))?.text()).toBe('ola mundo');

    // Primeiro envio falha: continua pendente.
    storage.failNext = true;
    await store.uploadPending();
    expect(await store.countPending()).toBe(1);

    // Segundo envio encontra arquivo já existente: trata como sucesso.
    storage.alreadyExistsIds.add(`user-a/${ref.id}`);
    await store.uploadPending();
    expect(await store.countPending()).toBe(0);
  });

  it('baixa sob demanda do servidor e faz cache local', async () => {
    const storage = new FakeStorage();
    storage.files.set('user-a/rem-1', new Blob(['conteudo remoto'], { type: 'text/plain' }));

    const store = freshStore(storage);
    const blob = await store.get('rem-1');
    expect(await blob?.text()).toBe('conteudo remoto');

    // Remove do servidor; deve continuar vindo do cache local.
    storage.files.clear();
    const cached = await store.get('rem-1');
    expect(await cached?.text()).toBe('conteudo remoto');
  });

  it('recusa arquivos maiores que 10 MB', async () => {
    const storage = new FakeStorage();
    const store = freshStore(storage);
    const huge = new File([new Uint8Array(MAX_ATTACHMENT_BYTES + 1)], 'grande.bin');
    await expect(store.add(huge)).rejects.toThrow(/10 MB/);
  });

  it('não envia anexos pendentes para outra conta nem os apaga', async () => {
    const storage = new FakeStorage();
    const store = freshStore(storage);

    const ref = await store.add(new File(['privado'], 'segredo.txt', { type: 'text/plain' }));
    await store.uploadPending(); // define dono como user-a e marca enviado
    expect(await store.countPending()).toBe(0);

    const pendingRef = await store.add(new File(['pendente'], 'offline.txt', { type: 'text/plain' }));
    expect(await store.countPending()).toBe(1);

    // Troca para user-b com pendência de user-a.
    storage.userId = 'user-b';
    await store.uploadPending();

    expect(storage.files.has(`user-b/${pendingRef.id}`)).toBe(false);
    expect(await store.countPending()).toBe(1);
    expect(await store.get(pendingRef.id)).toBeDefined();
    expect(await store.get(ref.id)).toBeDefined();
  });
});

describe('nomes difíceis', () => {
  it('mantém a referência legível com colchetes no nome', () => {
    const text = attachmentMarkdown({ id: 'x1', name: 'foto [1].jpg' });
    expect(parseAttachments(text)).toEqual([{ id: 'x1', name: 'foto (1).jpg' }]);
  });
});
