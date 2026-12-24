<script lang="ts">
  import { onMount } from 'svelte';
  import { fly } from 'svelte/transition';
  import Graph from './lib/graph/Graph.svelte';
  import GraphPanel from './lib/components/GraphPanel.svelte';
  import AccountPanel from './lib/components/AccountPanel.svelte';
  import AttachmentList from './lib/components/AttachmentList.svelte';
  import SearchResult from './lib/components/SearchResult.svelte';
  import { motionDuration } from './lib/components/motion';
  import MarkdownEditor from './lib/editor/MarkdownEditor.svelte';
  import { attachmentMarkdown, attachmentStore, parseAttachments } from './lib/attachments';
  import { searchNotes } from './lib/search';
  import { filterGraph } from './lib/graph/filter';
  import { loadSettings, saveSettings } from './lib/graph/settings';
  import { sampleGraph } from './lib/sample';
  import { loadPdf, noteFile, sendFile, type ShareFormat } from './lib/share';
  import { noteStore } from './lib/notes/store';
  import { backlinks, buildGraph } from './lib/notes/links';
  import type { Note } from './lib/notes/types';
  import type { GraphMode } from './lib/graph/types';
  import { formatConflictTitle, syncClient } from './lib/sync';
  import type { SyncStatus } from './lib/sync/types';

  type View = 'graph' | 'files' | 'search' | 'editor';
  let theme = $state('neon');
  let mode = $state<GraphMode>('brain');
  let settings = $state(loadSettings());
  let replay = $state(0);
  let notes = $state<Note[]>([]);
  let selected = $state<Note | null>(null);
  let draft = $state({ title: '', folder: '', body: '' });
  let view = $state<View>('graph');
  let search = $state('');
  let ready = $state(false);
  let sending = $state(false);
  let attaching = $state(false);
  let attachmentBusy = $state(false);
  let message = $state('');
  let syncStatus = $state<SyncStatus>({ state: 'signed-out', pending: 0, conflicts: 0 });
  let importInput: HTMLInputElement;
  let photoInput: HTMLInputElement;
  let cameraInput: HTMLInputElement;
  let fileInput: HTMLInputElement;
  let editor = $state<MarkdownEditor | undefined>(undefined);
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let saving: Promise<void> = Promise.resolve();
  let currentId = '';
  /** Conteúdo gravado em que o editor se baseia; detecta mudanças vindas da sincronização. */
  let baseline: Note | null = null;
  let revision = 0;
  let savingCount = 0;
  let saveFailed = false;
  let remoteRefresh = 0;
  const demo = typeof location !== 'undefined' && new URLSearchParams(location.search).has('demo');
  const demoGraph = demo ? sampleGraph(1000) : null;
  let sourceGraph = $derived(demoGraph ?? buildGraph(notes));
  let graph = $derived(filterGraph(sourceGraph, settings.filters, settings.groups));
  let results = $derived(searchNotes(notes, search).slice(0, 50));
  let attachmentRefs = $derived(parseAttachments(draft.body));
  let incoming = $derived(selected ? backlinks(notes, selected.id) : []);
  let folders = $derived([...new Set(notes.map((note) => note.folder))].sort());

  $effect(() => saveSettings(settings));
  $effect(() => {
    if (!selected) return;
    const id = selected.id;
    const patch = { title: draft.title, folder: draft.folder, body: draft.body };
    if (id !== currentId) return;
    if (patch.title === selected.title && patch.folder === selected.folder && patch.body === selected.body) return;
    revision++;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { void flush(); }, 400);
  });

  onMount(() => {
    void reload();
    // Habilita :active em versões do Safari iOS que exigem um listener de toque.
    const enableTouchActive = () => {};
    document.addEventListener('touchstart', enableTouchActive, { passive: true });
    const unsubscribeStatus = syncClient.subscribe((status) => { syncStatus = status; });
    const unsubscribeRemote = syncClient.onRemoteChange(() => { void refreshRemoteNotes(); });
    const leave = () => { void flush(); };
    const updateViewport = () => {
      document.documentElement.style.setProperty('--app-height', `${window.visualViewport?.height ?? window.innerHeight}px`);
    };
    updateViewport();
    window.visualViewport?.addEventListener('resize', updateViewport);
    window.addEventListener('pagehide', leave);
    document.addEventListener('visibilitychange', leave);
    return () => {
      clearTimeout(saveTimer);
      void flush();
      document.removeEventListener('touchstart', enableTouchActive);
      unsubscribeStatus();
      unsubscribeRemote();
      window.visualViewport?.removeEventListener('resize', updateViewport);
      window.removeEventListener('pagehide', leave);
      document.removeEventListener('visibilitychange', leave);
    };
  });

  async function reload() {
    try { notes = await noteStore.list(); ready = true; }
    catch { message = 'Não foi possível abrir as notas locais.'; ready = true; }
  }
  async function refreshRemoteNotes() {
    const sequence = ++remoteRefresh;
    try {
      const fresh = await noteStore.list();
      if (sequence !== remoteRefresh) return;
      notes = fresh;
      if (!selected || !currentId) return;
      const remote = fresh.find((note) => note.id === currentId);
      if (!remote) {
        // Com texto não salvo, o flush preserva o rascunho numa cópia.
        if (draft.title !== selected.title || draft.folder !== selected.folder || draft.body !== selected.body) {
          await flush();
          return;
        }
        clearTimeout(saveTimer);
        saveTimer = undefined;
        currentId = '';
        selected = null;
        view = 'files';
        message = 'A nota aberta foi excluída em outro dispositivo.';
        return;
      }
      const localPending = savingCount > 0 || saveTimer !== undefined ||
        draft.title !== selected.title || draft.folder !== selected.folder || draft.body !== selected.body;
      if (localPending) return;
      if (remote.updatedAt !== selected.updatedAt || remote.title !== selected.title || remote.folder !== selected.folder || remote.body !== selected.body) {
        baseline = remote;
        selected = remote;
        draft = { title: remote.title, folder: remote.folder, body: remote.body };
      }
    } catch { message = 'Não foi possível atualizar as notas recebidas.'; }
  }
  async function flush() {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    const id = currentId;
    if (!id || !selected || selected.id !== id) return saving;
    const patch = { title: draft.title.trim() || 'Sem título', folder: draft.folder.trim(), body: draft.body };
    if (patch.title === selected.title && patch.folder === selected.folder && patch.body === selected.body) return saving;
    const savedRevision = revision;
    saving = saving.then(async () => {
      savingCount++;
      try {
      const updated = baseline?.id === id ? await noteStore.updateIfUnchanged(id, baseline, patch) : null;
      if (updated) {
        baseline = updated;
        notes = notes.map((note) => note.id === id ? updated : note);
        if (currentId === id && revision === savedRevision) selected = updated;
      } else {
        // A nota mudou ou sumiu em outro aparelho: guarda o que foi digitado numa cópia.
        const copy = await noteStore.create({ ...patch, title: formatConflictTitle(patch.title) });
        notes = await noteStore.list();
        message = 'Esta nota mudou em outro dispositivo. Seu texto foi guardado numa cópia.';
        if (currentId === id) {
          baseline = copy;
          currentId = copy.id;
          selected = copy;
          draft = { ...draft, title: copy.title };
        }
      }
      saveFailed = false;
      syncClient.notifyLocalChange();
      } finally { savingCount--; }
    }).catch(() => { saveFailed = true; message = 'Falha ao salvar. Tente editar novamente.'; });
    return saving;
  }
  async function openNote(id: string) {
    await flush();
    const note = notes.find((item) => item.id === id) ?? await noteStore.get(id);
    if (!note) return;
    baseline = note;
    selected = note;
    currentId = note.id;
    draft = { title: note.title, folder: note.folder, body: note.body };
    view = 'editor';
  }
  async function openGraphNode(id: string) {
    const note = notes.find((item) => item.id === id);
    if (note) { await openNote(id); return; }
    const node = graph.nodes.find((item) => item.id === id);
    if (node?.kind === 'attachment') {
      // O ponto do anexo abre a nota que o contém.
      const link = graph.links.find((item) => item.source === id || item.target === id);
      if (link) await openNote(link.source === id ? link.target : link.source);
      return;
    }
    if (node?.kind === 'missing') await openOrCreate(node.title);
  }
  async function openOrCreate(title: string) {
    title = title.split('#')[0].trim();
    if (!title) return;
    const existing = notes.find((note) => note.title.toLocaleLowerCase() === title.toLocaleLowerCase());
    if (existing) { await openNote(existing.id); return; }
    await createNote(title);
  }
  async function createNote(title = 'Sem título', folder = '') {
    await flush();
    const note = await noteStore.create({ title, folder });
    notes = [...notes, note];
    syncClient.notifyLocalChange();
    await openNote(note.id);
  }
  async function createToday() {
    const date = new Date();
    const title = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    await openOrCreate(title);
  }
  async function deleteNote() {
    if (!selected || !confirm(`Excluir “${selected.title}”?`)) return;
    clearTimeout(saveTimer);
    const id = selected.id;
    currentId = '';
    await noteStore.remove(id);
    notes = notes.filter((note) => note.id !== id);
    syncClient.notifyLocalChange();
    selected = null;
    view = 'files';
  }
  async function addAttachments(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    attaching = false;
    if (!selected || !files.length) return;
    attachmentBusy = true;
    let added = 0;
    const failures: string[] = [];
    try {
      for (const file of files) {
        if (file.size > 10 * 1024 * 1024) {
          failures.push(`${file.name}: acima de 10 MB`);
          continue;
        }
        try {
          const ref = await attachmentStore.add(file);
          const markdownText = `${attachmentMarkdown(ref)}\n`;
          if (editor) editor.insertAtCursor(markdownText);
          else draft.body += markdownText;
          added++;
        } catch {
          failures.push(`${file.name}: não foi possível anexar`);
        }
      }
      if (added) {
        await flush();
        syncClient.notifyLocalChange();
      }
      if (failures.length) message = failures.join(' · ');
      else if (added) message = `${added} anexo${added === 1 ? '' : 's'} adicionado${added === 1 ? '' : 's'}.`;
    } finally { attachmentBusy = false; }
  }
  function toggleSend() {
    sending = !sending;
    // Carrega o gerador antes: o iPhone só compartilha logo após o toque.
    if (sending) void loadPdf();
  }
  async function sendNote(format: ShareFormat) {
    sending = false;
    try {
      const file = await noteFile({ title: draft.title.trim() || 'Sem título', body: draft.body }, format);
      if (await sendFile(file) === 'downloaded') message = `${file.name} baixado.`;
      void flush();
    } catch { message = 'Não foi possível gerar o arquivo.'; }
  }
  async function exportNotes() {
    await flush();
    const blob = new Blob([JSON.stringify({ version: 1, notes }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'openotes-notas.json';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function importNotes(event: Event) {
    const file = (event.currentTarget as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const entries: unknown = Array.isArray(data) ? data : data.notes;
      if (!Array.isArray(entries) || !entries.every((item) => item && typeof item.title === 'string' && typeof item.body === 'string' && typeof item.folder === 'string')) throw new Error('invalid');
      await flush();
      for (const item of entries as Note[]) await noteStore.create({ title: item.title, folder: item.folder, body: item.body });
      if (entries.length) syncClient.notifyLocalChange();
      await reload();
      message = `${entries.length} notas importadas.`;
    } catch { message = 'Arquivo JSON inválido ou importação interrompida.'; }
    importInput.value = '';
  }
  function setTheme(event: Event) {
    theme = (event.currentTarget as HTMLSelectElement).value;
    document.documentElement.dataset.theme = theme;
  }
  async function syncNow() {
    await flush();
    if (saveFailed) throw new Error('Não foi possível salvar a nota aberta. Tente novamente antes de sincronizar.');
    await syncClient.syncNow();
  }
</script>

<svelte:head><meta name="description" content="Openotes, notas conectadas" /></svelte:head>
<main class="workspace">
  <header class="topbar">
    <strong>OPENOTES<span>_</span></strong>
    <div class="controls">
      {#if view === 'graph'}
        <button onclick={() => mode = mode === 'brain' ? 'free' : 'brain'}>{mode === 'brain' ? 'CÉREBRO' : 'LIVRE'}</button>
        <GraphPanel bind:settings bind:replay />
      {/if}
      <select aria-label="Tema" value={theme} onchange={setTheme}><option value="neon">Neon</option><option value="hermes">Hermes</option><option value="light">Claro</option></select>
      <AccountPanel status={syncStatus} onSignIn={(email, password) => syncClient.signIn(email, password)} onSignUp={(email, password) => syncClient.signUp(email, password)} onSignOut={() => syncClient.signOut()} onSyncNow={syncNow} />
    </div>
  </header>

  {#if message}<p class="status" role="status" in:fly={{ y: -6, duration: motionDuration(), opacity: 0 }} out:fly={{ y: -6, duration: motionDuration(), opacity: 0 }}>{message}<button aria-label="Dispensar aviso" onclick={() => message = ''}>×</button></p>{/if}
  {#if !ready}<div class="empty view-enter">Carregando notas…</div>
  {:else if view === 'graph'}
    {#if !demo && notes.length === 0}
      <div class="empty view-enter"><p>Nenhuma nota ainda.</p><button onclick={() => createNote()}>Criar primeira nota</button></div>
    {:else}
      <div class="graph-stage view-enter"><Graph {graph} {mode} display={settings.display} {replay} onopen={openGraphNode} /></div>
    {/if}
  {:else if view === 'files'}
    <section class="browser view-enter"><h1>Arquivos</h1>
      {#if notes.length === 0}<div class="empty"><p>Nenhuma nota ainda.</p><button onclick={() => createNote()}>Criar primeira nota</button></div>{/if}
      {#each folders as folder}<details open><summary>{folder || '/ raiz'}</summary><ul>{#each notes.filter((note) => note.folder === folder).sort((a, b) => a.title.localeCompare(b.title)) as note}<li><button onclick={() => openNote(note.id)}>{note.title}</button></li>{/each}</ul></details>{/each}
    </section>
  {:else if view === 'search'}
    <section class="browser view-enter"><h1>Busca</h1><input class="search-input" type="search" bind:value={search} placeholder="Título ou texto" aria-label="Buscar notas" /><p class="search-hint">Use "frase exata", tag:nome, pasta:nome ou anexo:nome.</p><ul>{#each results as hit (hit.note.id)}<SearchResult {hit} onopen={openNote} />{/each}</ul>{#if results.length === 50}<p class="search-hint">Mostrando os primeiros 50 resultados. Refine a busca.</p>{/if}</section>
  {:else if selected}
    <section class="note-screen view-enter">
      <div class="note-meta"><input aria-label="Título" class="title-input" bind:value={draft.title} placeholder="Título" /><input aria-label="Pasta" bind:value={draft.folder} placeholder="Pasta (vazia = raiz)" /><button aria-expanded={attaching} onclick={() => attaching = !attaching} disabled={attachmentBusy}>Anexar</button><button aria-expanded={sending} onclick={toggleSend}>Enviar</button><button class="danger" onclick={deleteNote}>Excluir</button></div>
      {#if attaching}<div class="attach-menu" in:fly={{ y: -5, duration: motionDuration(), opacity: 0 }} out:fly={{ y: -5, duration: motionDuration(), opacity: 0 }}><button onclick={() => photoInput.click()}>Fotos</button><button onclick={() => cameraInput.click()}>Câmera</button><button onclick={() => fileInput.click()}>Arquivos</button><span>Até 10 MB por arquivo</span></div>{/if}
      {#if sending}<div class="send-menu" in:fly={{ y: -5, duration: motionDuration(), opacity: 0 }} out:fly={{ y: -5, duration: motionDuration(), opacity: 0 }}><span>Enviar como</span><button onclick={() => sendNote('txt')}>TXT</button><button onclick={() => sendNote('pdf')}>PDF</button></div>{/if}
      {#key selected.id}<MarkdownEditor bind:this={editor} bind:body={draft.body} titles={notes.map((note) => note.title)} onlink={openOrCreate} />{/key}
      <AttachmentList refs={attachmentRefs} />
      <details class="backlinks"><summary>Backlinks ({incoming.length})</summary><ul>{#each incoming as note}<li><button onclick={() => openNote(note.id)}>{note.title}</button></li>{/each}</ul></details>
    </section>
  {/if}

  <nav class="bottom-nav" aria-label="Navegação">
    <button class={{ active: view === 'graph' }} onclick={() => view = 'graph'}>◇<span>Gráfico</span></button>
    <button class={{ active: view === 'files' }} onclick={() => view = 'files'}>▤<span>Arquivos</span></button>
    <button class={{ active: view === 'search' }} onclick={() => view = 'search'}>⌕<span>Busca</span></button>
    <button onclick={() => createNote()}>＋<span>Nova</span></button>
    <button onclick={createToday}>▣<span>Hoje</span></button>
    <button onclick={exportNotes}>⇩<span>Exportar</span></button>
    <button onclick={() => importInput.click()}>⇧<span>Importar</span></button>
  </nav>
  <input class="hidden-file" bind:this={importInput} type="file" accept="application/json,.json" onchange={importNotes} aria-label="Importar notas JSON" />
  <input class="hidden-file" bind:this={photoInput} type="file" accept="image/*" multiple onchange={addAttachments} aria-label="Escolher fotos" />
  <input class="hidden-file" bind:this={cameraInput} type="file" accept="image/*" capture="environment" onchange={addAttachments} aria-label="Usar câmera" />
  <input class="hidden-file" bind:this={fileInput} type="file" multiple onchange={addAttachments} aria-label="Escolher arquivos" />
</main>
