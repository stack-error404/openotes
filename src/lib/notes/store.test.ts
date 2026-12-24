import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { createNoteStore, generateId } from './store';

let dbCounter = 0;
function freshStore() {
  return createNoteStore(`openotes-test-${Date.now()}-${++dbCounter}`);
}

describe('noteStore', () => {
  it('gera IDs únicos sem usar crypto.randomUUID', () => {
    const ids = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const id = generateId();
      expect(id.length).toBeGreaterThan(8);
      ids.add(id);
    }
    expect(ids.size).toBe(200);
  });

  it('cria, lista, busca e atualiza notas', async () => {
    const store = freshStore();
    expect(await store.list()).toEqual([]);

    const a = await store.create({ title: 'Primeira', folder: 'diario', body: 'Olá #teste' });
    const b = await store.create({ title: 'Segunda', body: '[[Primeira]]' });

    expect(a.folder).toBe('diario');
    expect(b.folder).toBe('');
    expect(await store.get(a.id)).toEqual(a);

    const updated = await store.update(a.id, { body: 'Editada', title: 'Primeira v2' });
    expect(updated.title).toBe('Primeira v2');
    expect(updated.body).toBe('Editada');
    expect(updated.folder).toBe('diario');
    expect(updated.updatedAt).toBeGreaterThan(a.updatedAt);

    const list = await store.list();
    expect(list.map((n) => n.id)).toEqual([a.id, b.id]);
  });

  it('faz exclusão lógica e oculta a nota de list() e get()', async () => {
    const store = freshStore();
    const note = await store.create({ title: 'Temporária' });
    await store.remove(note.id);

    expect(await store.get(note.id)).toBeUndefined();
    expect(await store.list()).toEqual([]);
    await expect(store.update(note.id, { title: 'Falha' })).rejects.toThrow();
  });
});

describe('salvamento do editor', () => {
  it('não grava por cima de uma nota que mudou ou foi excluída', async () => {
    const store = createNoteStore('editor-guard');
    const opened = await store.create({ title: 'A', body: 'base' });
    await store.update(opened.id, { body: 'chegou do outro aparelho' });
    const draft = { title: 'A', folder: '', body: 'digitado aqui' };
    expect(await store.updateIfUnchanged(opened.id, opened, draft)).toBeNull();
    expect((await store.get(opened.id))!.body).toBe('chegou do outro aparelho');
    const current = (await store.get(opened.id))!;
    expect((await store.updateIfUnchanged(opened.id, current, draft))!.body).toBe('digitado aqui');
    await store.remove(opened.id);
    expect(await store.updateIfUnchanged(opened.id, current, draft)).toBeNull();
  });
});
