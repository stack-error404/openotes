<script lang="ts">
  import { onMount } from 'svelte';
  import type { Component } from 'svelte';
  import { Network, FolderOpen, Search, Plus, CalendarDays, Download, Upload, Paperclip, Send, Trash2, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, X, FileText, ChevronRight } from '@lucide/svelte';
  import { fly } from 'svelte/transition';
  import Graph from './lib/graph/Graph.svelte';
  import GraphPanel from './lib/components/GraphPanel.svelte';
  import AccountPanel from './lib/components/AccountPanel.svelte';
  import AttachmentList from './lib/components/AttachmentList.svelte';
  import SearchResult from './lib/components/SearchResult.svelte';
  import NotePreview from './lib/components/NotePreview.svelte';
  import Appearance from './lib/components/Appearance.svelte';
  import WindowsTitleBar from './lib/components/WindowsTitleBar.svelte';
  import { motionDuration } from './lib/components/motion';
  import MarkdownEditor from './lib/editor/MarkdownEditor.svelte';
  import { attachmentMarkdown, attachmentStore, parseAttachments } from './lib/attachments';
  import { searchNotes } from './lib/search';
  import { filterGraph } from './lib/graph/filter';
  import { loadSettings, saveSettings } from './lib/graph/settings';
  import { sampleGraph } from './lib/sample';
  import { loadPdf, noteFile, sendFile, type ShareFormat } from './lib/share';
  import { noteStore } from './lib/notes/store';
  import { backlinks, buildGraph, parseLinks, parseTags } from './lib/notes/links';
  import type { Note } from './lib/notes/types';
  import type { GraphData, GraphDisplay, GraphMode } from './lib/graph/types';
  import { formatConflictTitle, syncClient } from './lib/sync';
  import type { SyncStatus } from './lib/sync/types';

  type View = 'graph' | 'files' | 'search' | 'editor';
  type HoverTarget = { id: string; x: number; y: number } | null;
  const HoverGraph = Graph as unknown as Component<{
    graph: GraphData;
    mode?: GraphMode;
    display?: GraphDisplay;
    replay?: number;
    onopen?: (id: string) => void;
    onhover?: (target: HoverTarget) => void;
  }>;
  type DesktopTab = { key: string; kind: 'graph' } | { key: string; kind: 'note'; noteId: string };
  type SidebarMode = 'files' | 'search';
  type FolderBranch = { name: string; path: string; notes: Note[]; children: FolderBranch[] };
  function buildFolderTree(entries: Note[]): FolderBranch {
    const root: FolderBranch = { name: '/ raiz', path: '', notes: [], children: [] };
    const byPath = new Map<string, FolderBranch>([['', root]]);
    for (const note of entries) {
      let parent = root;
      for (const part of note.folder.split('/').filter(Boolean)) {
        const path = parent.path ? `${parent.path}/${part}` : part;
        let child = byPath.get(path);
        if (!child) {
          child = { name: part, path, notes: [], children: [] };
          parent.children.push(child);
          byPath.set(path, child);
        }
        parent = child;
      }
      parent.notes.push(note);
    }
    const sort = (branch: FolderBranch) => {
      branch.children.sort((a, b) => a.name.localeCompare(b.name));
      branch.notes.sort((a, b) => a.title.localeCompare(b.title));
      branch.children.forEach(sort);
    };
    sort(root);
    return root;
  }
  const THEMES = [
    ['neon', 'Neon'], ['hermes', 'Hermes'], ['light', 'Claro'],
    ['void', 'Void · Lima'], ['midnight', 'Midnight · Índigo'], ['abyss', 'Abyss · Ciano'],
    ['graphite', 'Graphite · Mono'], ['paper', 'Paper · Azul'], ['bone', 'Bone · Âmbar'],
  ];
  const FONTS = [
    ['padrao', 'Padrão'], ['inter', 'Inter'], ['space', 'Space Grotesk'], ['mono', 'JetBrains Mono'],
    ['serif', 'Lora (serifada)'], ['nunito', 'Nunito (arredondada)'], ['legivel', 'Atkinson (mais legível)'],
  ];
  const initialFont = savedFont();
  let font = $state(initialFont);
  applyFont(initialFont);

  function savedFont(): string {
    let saved: string | null = null;
    try { saved = localStorage.getItem('openotes.font'); } catch { /* sem armazenamento */ }
    return FONTS.some(([id]) => id === saved) ? saved! : 'padrao';
  }
  function applyFont(id: string) {
    document.documentElement.dataset.font = id;
  }
  // O tema escolhido é lembrado neste aparelho.
  const initialTheme = savedTheme();
  let theme = $state(initialTheme);
  applyTheme(initialTheme);

  function savedTheme(): string {
    let saved: string | null = null;
    try { saved = localStorage.getItem('openotes.theme'); } catch { /* sem armazenamento */ }
    return THEMES.some(([id]) => id === saved) ? saved! : 'neon';
  }
  function applyTheme(id: string) {
    document.documentElement.dataset.theme = id;
    // Barra de status do celular acompanha o fundo do tema.
    const background = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    if (background) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', background);
  }
  let mode = $state<GraphMode>('brain');
  let settings = $state(loadSettings());
  let replay = $state(0);
  let notes = $state<Note[]>([]);
  let selected = $state<Note | null>(null);
  let draft = $state({ title: '', folder: '', body: '' });
  let view = $state<View>('graph');
  let search = $state('');
  let desktop = $state(false);
  let desktopTabs = $state<DesktopTab[]>([{ key: 'graph', kind: 'graph' }]);
  let activeTab = $state('graph');
  let sidebarMode = $state<SidebarMode>('files');
  let leftOpen = $state(false);
  let rightOpen = $state(false);
  let rightWidth = $state(255);
  let preview = $state<{ note: Note; x: number; y: number } | null>(null);
  let leftWidth = $state(260);
  let contextMenu = $state<{ id: string; x: number; y: number } | null>(null);
  let launcher = $state<'quick' | 'commands' | null>(null);
  let launcherQuery = $state('');
  let launcherInput = $state<HTMLInputElement | undefined>(undefined);
  let tabSerial = 0;
  let graphOpenNewTab = false;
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
  // ?demo=60, ?demo=300 ou ?demo (1000): notas falsas só no gráfico.
  const demoGraph = demo ? sampleGraph(Number(new URLSearchParams(location.search).get('demo')) || 1000) : null;
  let sourceGraph = $derived(demoGraph ?? buildGraph(notes));
  let graph = $derived(filterGraph(sourceGraph, settings.filters, settings.groups));
  let results = $derived(searchNotes(notes, search).slice(0, 50));
  let attachmentRefs = $derived(parseAttachments(draft.body));
  let incoming = $derived(selected ? backlinks(notes, selected.id) : []);
  let folders = $derived([...new Set(notes.map((note) => note.folder))].sort());
  let folderTree = $derived(buildFolderTree(notes));
  let outgoing = $derived(selected ? parseLinks(draft.body) : []);
  let currentTags = $derived(selected ? parseTags(draft.body) : []);
  let launcherNotes = $derived(notes.filter((note) => note.title.toLocaleLowerCase().includes(launcherQuery.toLocaleLowerCase())).slice(0, 30));

  function showPreview(note: Note | undefined, x: number, y: number) {
    if (!desktop || !note) { preview = null; return; }
    if (preview?.note.id === note.id) return;
    preview = { note, x, y };
  }
  function graphHover(target: HoverTarget) {
    showPreview(target ? notes.find((note) => note.id === target.id) : undefined, target?.x ?? 0, target?.y ?? 0);
  }
  function linkHover(title: string | null, x: number, y: number) {
    showPreview(title ? notes.find((note) => note.title.toLocaleLowerCase() === title.toLocaleLowerCase()) : undefined, x, y);
  }

  $effect(() => { if (launcher && launcherInput) queueMicrotask(() => launcherInput?.focus()); });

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
    const desktopQuery = window.matchMedia('(min-width: 900px) and (pointer: fine)');
    desktop = desktopQuery.matches;
    const onDesktopChange = async () => {
      await flush();
      desktop = desktopQuery.matches;
      if (desktop) {
        if (view === 'editor' && selected) {
          const existing = desktopTabs.find((tab) => tab.kind === 'note' && tab.noteId === selected?.id);
          if (existing) activeTab = existing.key;
          else {
            const tab = { key: `note-${++tabSerial}`, kind: 'note' as const, noteId: selected.id };
            desktopTabs = [...desktopTabs, tab];
            activeTab = tab.key;
          }
        } else {
          activeTab = 'graph';
          if (view === 'search') sidebarMode = 'search';
        }
      } else {
        view = activeTab === 'graph' ? 'graph' : selected ? 'editor' : 'files';
      }
    };
    desktopQuery.addEventListener('change', onDesktopChange);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { launcher = null; contextMenu = null; return; }
      if (!desktop || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLocaleLowerCase();
      if (!['n', 'o', 'p', 'g', 'w'].includes(key)) return;
      event.preventDefault();
      if (key === 'n') void createNote();
      if (key === 'o') { launcher = 'quick'; launcherQuery = ''; }
      if (key === 'p') { launcher = 'commands'; launcherQuery = ''; }
      if (key === 'g') void openGraphTab();
      if (key === 'w') void closeTab(activeTab);
    };
    window.addEventListener('keydown', onKeyDown);
    const captureGraphModifier = (event: PointerEvent) => {
      if (event.target instanceof HTMLCanvasElement) graphOpenNewTab = event.ctrlKey || event.metaKey;
    };
    window.addEventListener('pointerdown', captureGraphModifier, true);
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
      desktopQuery.removeEventListener('change', onDesktopChange);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', captureGraphModifier, true);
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
        const removedId = currentId;
        // Com texto não salvo, o flush preserva o rascunho numa cópia.
        if (draft.title !== selected.title || draft.folder !== selected.folder || draft.body !== selected.body) {
          await flush();
          return;
        }
        clearTimeout(saveTimer);
        saveTimer = undefined;
        currentId = '';
        selected = null;
        if (desktop) {
          desktopTabs = desktopTabs.filter((tab) => tab.kind !== 'note' || tab.noteId !== removedId);
          if (!desktopTabs.some((tab) => tab.kind === 'graph')) desktopTabs = [{ key: 'graph', kind: 'graph' }, ...desktopTabs];
          activeTab = 'graph';
          view = 'graph';
        } else view = 'files';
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
          if (desktop) desktopTabs = desktopTabs.map((tab) => tab.key === activeTab && tab.kind === 'note' ? { ...tab, noteId: copy.id } : tab);
        }
      }
      saveFailed = false;
      syncClient.notifyLocalChange();
      } finally { savingCount--; }
    }).catch(() => { saveFailed = true; message = 'Falha ao salvar. Tente editar novamente.'; });
    return saving;
  }
  async function openNote(id: string, newTab = false) {
    preview = null;
    await flush();
    if (saveFailed) return;
    const note = notes.find((item) => item.id === id) ?? await noteStore.get(id);
    if (!note) return;
    if (desktop) {
      const existing = newTab ? undefined : desktopTabs.find((tab) => tab.kind === 'note' && tab.noteId === id);
      if (existing) activeTab = existing.key;
      else if (!newTab) {
        const current = desktopTabs.find((tab) => tab.key === activeTab);
        if (current?.kind === 'note') {
          desktopTabs = desktopTabs.map((tab) => tab.key === activeTab ? { ...tab, noteId: id } : tab);
        } else {
          const tab = { key: `note-${++tabSerial}`, kind: 'note' as const, noteId: id };
          desktopTabs = [...desktopTabs, tab];
          activeTab = tab.key;
        }
      } else {
        const tab = { key: `note-${++tabSerial}`, kind: 'note' as const, noteId: id };
        desktopTabs = [...desktopTabs, tab];
        activeTab = tab.key;
      }
    }
    baseline = note;
    selected = note;
    currentId = note.id;
    draft = { title: note.title, folder: note.folder, body: note.body };
    view = 'editor';
  }
  async function activateTab(key: string) {
    preview = null;
    if (key === activeTab) return;
    await flush();
    if (saveFailed) return;
    const tab = desktopTabs.find((item) => item.key === key);
    if (!tab) return;
    activeTab = key;
    if (tab.kind === 'graph') { view = 'graph'; leftOpen = false; rightOpen = false; return; }
    const note = notes.find((item) => item.id === tab.noteId) ?? await noteStore.get(tab.noteId);
    if (!note) { await closeTab(key); return; }
    baseline = note;
    selected = note;
    currentId = note.id;
    draft = { title: note.title, folder: note.folder, body: note.body };
    view = 'editor';
  }
  async function closeTab(key: string) {
    if (key === activeTab) {
      await flush();
      if (saveFailed) return;
    }
    const oldIndex = desktopTabs.findIndex((tab) => tab.key === key);
    const remaining = desktopTabs.filter((tab) => tab.key !== key);
    desktopTabs = remaining.length ? remaining : [{ key: 'graph', kind: 'graph' }];
    if (activeTab === key) {
      const next = desktopTabs[Math.max(0, Math.min(desktopTabs.length - 1, oldIndex - 1))];
      activeTab = '';
      await activateTab(next.key);
    }
  }
  async function openGraphTab() {
    preview = null;
    await flush();
    if (saveFailed) return;
    if (!desktopTabs.some((tab) => tab.kind === 'graph')) desktopTabs = [{ key: 'graph', kind: 'graph' }, ...desktopTabs];
    activeTab = 'graph';
    view = 'graph';
    leftOpen = false;
    rightOpen = false;
  }
  async function openGraphNode(id: string) {
    const newTab = desktop && graphOpenNewTab;
    graphOpenNewTab = false;
    if (demo) return; // pontos da demonstração nunca viram notas reais
    const note = notes.find((item) => item.id === id);
    if (note) { await openNote(id, newTab); return; }
    const node = graph.nodes.find((item) => item.id === id);
    if (node?.kind === 'attachment') {
      // O ponto do anexo abre a nota que o contém.
      const link = graph.links.find((item) => item.source === id || item.target === id);
      if (link) await openNote(link.source === id ? link.target : link.source, newTab);
      return;
    }
    if (node?.kind === 'missing') await openOrCreate(node.title, newTab);
  }
  async function openOrCreate(title: string, newTab = false) {
    title = title.split('#')[0].trim();
    if (!title) return;
    const existing = notes.find((note) => note.title.toLocaleLowerCase() === title.toLocaleLowerCase());
    if (existing) { await openNote(existing.id, newTab); return; }
    await createNote(title);
  }
  async function createNote(title = 'Sem título', folder = '') {
    await flush();
    if (saveFailed) return;
    const note = await noteStore.create({ title, folder });
    notes = [...notes, note];
    syncClient.notifyLocalChange();
    await openNote(note.id, desktop);
  }
  async function createToday() {
    const date = new Date();
    const title = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    await openOrCreate(title);
  }
  async function deleteNoteById(id: string) {
    const note = notes.find((item) => item.id === id);
    if (!note || !confirm(`Excluir “${note.title}”?`)) return;
    if (currentId === id) {
      clearTimeout(saveTimer);
      currentId = '';
      baseline = null;
      selected = null;
    }
    await noteStore.remove(id);
    notes = notes.filter((note) => note.id !== id);
    syncClient.notifyLocalChange();
    desktopTabs = desktopTabs.filter((tab) => tab.kind !== 'note' || tab.noteId !== id);
    if (!desktopTabs.length) desktopTabs = [{ key: 'graph', kind: 'graph' }];
    if (desktop) {
      if (!desktopTabs.some((tab) => tab.key === activeTab)) {
        if (!desktopTabs.some((tab) => tab.kind === 'graph')) desktopTabs = [{ key: 'graph', kind: 'graph' }, ...desktopTabs];
        activeTab = 'graph';
      }
      view = activeTab === 'graph' ? 'graph' : 'editor';
    } else view = 'files';
    contextMenu = null;
  }
  async function deleteNote() { if (selected) await deleteNoteById(selected.id); }
  async function renameNote(id: string) {
    contextMenu = null;
    const note = notes.find((item) => item.id === id);
    if (!note) return;
    const title = prompt('Novo título da nota', note.title)?.trim();
    if (!title || title === note.title) return;
    if (currentId === id) await flush();
    if (saveFailed) return;
    const latest = notes.find((item) => item.id === id) ?? note;
    try {
      const updated = await noteStore.updateIfUnchanged(id, latest, { title, folder: latest.folder, body: latest.body });
      if (!updated) { message = 'A nota mudou em outro dispositivo. Reabra antes de renomear.'; return; }
      notes = notes.map((item) => item.id === id ? updated : item);
      if (currentId === id) {
        baseline = updated;
        selected = updated;
        draft.title = title;
      }
      syncClient.notifyLocalChange();
    } catch { message = 'Não foi possível renomear a nota.'; }
  }
  function showContext(event: MouseEvent, id: string) {
    if (!desktop) return;
    event.preventDefault();
    contextMenu = { id, x: Math.min(event.clientX, window.innerWidth - 180), y: Math.min(event.clientY, window.innerHeight - 110) };
  }
  function startSidebarResize(event: PointerEvent) {
    if (!desktop || !leftOpen) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = leftWidth;
    const move = (next: PointerEvent) => { leftWidth = Math.max(190, Math.min(480, startWidth + next.clientX - startX)); };
    const stop = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop, { once: true });
  }
  function startRightResize(event: PointerEvent) {
    if (!desktop || !rightOpen) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = rightWidth;
    const move = (next: PointerEvent) => { rightWidth = Math.max(210, Math.min(440, startWidth + startX - next.clientX)); };
    const stop = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop, { once: true });
  }
  function runCommand(command: string) {
    launcher = null;
    if (command === 'new') void createNote();
    if (command === 'today') void createToday();
    if (command === 'graph') void openGraphTab();
    if (command === 'files') { leftOpen = true; sidebarMode = 'files'; }
    if (command === 'search') { leftOpen = true; sidebarMode = 'search'; }
    if (command === 'export') void exportNotes();
    if (command === 'import') importInput.click();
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
  function setTheme(id: string) {
    theme = id;
    applyTheme(id);
    try { localStorage.setItem('openotes.theme', id); } catch { /* sem armazenamento */ }
  }
  function setFont(id: string) {
    font = id;
    applyFont(id);
    try { localStorage.setItem('openotes.font', id); } catch { /* sem armazenamento */ }
  }
  async function syncNow() {
    await flush();
    if (saveFailed) throw new Error('Não foi possível salvar a nota aberta. Tente novamente antes de sincronizar.');
    await syncClient.syncNow();
  }
</script>

{#snippet graphContent()}
  {#if !demo && notes.length === 0}
    <div class="empty view-enter"><p>Nenhuma nota ainda.</p><button onclick={() => createNote()}>Criar primeira nota</button></div>
  {:else}
    <div class="graph-stage view-enter"><HoverGraph {graph} {mode} display={settings.display} {replay} onopen={openGraphNode} onhover={graphHover} /></div>
  {/if}
{/snippet}

{#snippet folderContent(branch: FolderBranch)}
  <details open class="folder-tree">
    <summary><ChevronRight size={14} class="folder-chevron" /><span>{branch.name}</span><button title={`Nova nota em ${branch.path || 'raiz'}`} aria-label={`Nova nota em ${branch.path || 'raiz'}`} onclick={(event) => { event.preventDefault(); event.stopPropagation(); void createNote('Sem título', branch.path); }}><Plus size={16} /></button></summary>
    <div class="folder-children">
      {#each branch.children as child (child.path)}{@render folderContent(child)}{/each}
      <ul>{#each branch.notes as note (note.id)}<li><button class={{ 'current-note': activeTab !== 'graph' && selected?.id === note.id }} title={`${note.title} · Ctrl+clique abre em nova aba`} oncontextmenu={(event) => showContext(event, note.id)} onclick={(event) => openNote(note.id, event.ctrlKey || event.metaKey)}>{note.title}</button></li>{/each}</ul>
    </div>
  </details>
{/snippet}

{#snippet noteContent()}
  {#if selected}
    <section class="note-screen view-enter">
      <div class="note-meta"><input aria-label="Título" class="title-input" bind:value={draft.title} placeholder="Título" /><input aria-label="Pasta" bind:value={draft.folder} placeholder="Pasta (vazia = raiz)" /><button title="Anexar arquivos" aria-expanded={attaching} onclick={() => attaching = !attaching} disabled={attachmentBusy}><Paperclip size={16} /> Anexar</button><button title="Enviar nota" aria-expanded={sending} onclick={toggleSend}><Send size={16} /> Enviar</button><button class="danger" title="Excluir nota" onclick={deleteNote}><Trash2 size={16} /> Excluir</button></div>
      {#if attaching}<div class="attach-menu" in:fly={{ y: -5, duration: motionDuration(), opacity: 0 }} out:fly={{ y: -5, duration: motionDuration(), opacity: 0 }}><button onclick={() => photoInput.click()}>Fotos</button><button onclick={() => cameraInput.click()}>Câmera</button><button onclick={() => fileInput.click()}>Arquivos</button><span>Até 10 MB por arquivo</span></div>{/if}
      {#if sending}<div class="send-menu" in:fly={{ y: -5, duration: motionDuration(), opacity: 0 }} out:fly={{ y: -5, duration: motionDuration(), opacity: 0 }}><span>Enviar como</span><button onclick={() => sendNote('txt')}>TXT</button><button onclick={() => sendNote('pdf')}>PDF</button></div>{/if}
      {#key selected.id}<MarkdownEditor bind:this={editor} bind:body={draft.body} titles={notes.map((note) => note.title)} onlink={openOrCreate} onhover={linkHover} {desktop} />{/key}
      {#if !desktop}<AttachmentList refs={attachmentRefs} /><details class="backlinks"><summary>Backlinks ({incoming.length})</summary><ul>{#each incoming as note}<li><button onclick={() => openNote(note.id)}>{note.title}</button></li>{/each}</ul></details>{/if}
    </section>
  {/if}
{/snippet}

<svelte:head><meta name="description" content="Openotes, notas conectadas" /></svelte:head>
<main class={['workspace', { 'graph-mobile': !desktop && view === 'graph', 'note-mobile': !desktop && view === 'editor' }]}>
  <WindowsTitleBar />
  <header class="topbar">
    <strong>OPENOTES<span>_</span></strong>
    <div class="controls">
      {#if view === 'graph'}
        <button onclick={() => mode = mode === 'brain' ? 'free' : 'brain'}>{mode === 'brain' ? 'CÉREBRO' : 'LIVRE'}</button>
        <GraphPanel bind:settings bind:replay />
      {/if}
      <Appearance themes={THEMES} fonts={FONTS} {theme} {font} ontheme={setTheme} onfont={setFont} />
      <AccountPanel status={syncStatus} onSignIn={(email, password) => syncClient.signIn(email, password)} onSignUp={(email, password) => syncClient.signUp(email, password)} onSignOut={() => syncClient.signOut()} onSyncNow={syncNow} />
    </div>
  </header>

  {#if message}<p class="status" role="status" in:fly={{ y: -6, duration: motionDuration(), opacity: 0 }} out:fly={{ y: -6, duration: motionDuration(), opacity: 0 }}>{message}<button title="Dispensar aviso" aria-label="Dispensar aviso" onclick={() => message = ''}><X size={16} /></button></p>{/if}
  {#if !ready}<div class="empty view-enter">Carregando notas…</div>
  {:else if desktop}
    <div class="desktop-shell">
      <nav class="desktop-rail" aria-label="Ferramentas">
        <button title="Gráfico (Ctrl+G)" aria-label="Gráfico" class={{ active: activeTab === 'graph' }} onclick={openGraphTab}><Network size={20} /></button>
        <button title="Arquivos" aria-label="Arquivos" class={{ active: sidebarMode === 'files' && leftOpen }} onclick={() => { sidebarMode = 'files'; leftOpen = true; }}><FolderOpen size={20} /></button>
        <button title="Busca" aria-label="Busca" class={{ active: sidebarMode === 'search' && leftOpen }} onclick={() => { sidebarMode = 'search'; leftOpen = true; }}><Search size={20} /></button>
        <button title="Nova nota (Ctrl+N)" aria-label="Nova nota" onclick={() => createNote()}><Plus size={20} /></button>
        <button title="Nota de hoje" aria-label="Nota de hoje" onclick={createToday}><CalendarDays size={20} /></button>
        <button title="Exportar notas" aria-label="Exportar notas" onclick={exportNotes}><Download size={20} /></button>
        <button title="Importar notas" aria-label="Importar notas" onclick={() => importInput.click()}><Upload size={20} /></button>
      </nav>
      {#if leftOpen}
        <aside class="desktop-sidebar" style:width={`${leftWidth}px`} aria-label="Barra lateral esquerda" in:fly={{ x: -12, duration: motionDuration(), opacity: 0 }} out:fly={{ x: -12, duration: motionDuration(), opacity: 0 }}>
          <header><strong>{sidebarMode === 'files' ? 'ARQUIVOS' : 'BUSCA'}</strong><button title="Recolher barra lateral" aria-label="Recolher barra lateral esquerda" onclick={() => leftOpen = false}><PanelLeftClose size={17} /></button></header>
          {#if sidebarMode === 'files'}
            <div class="sidebar-scroll">
              {@render folderContent(folderTree)}
              {#if notes.length === 0}<div class="sidebar-empty">Sem notas. <button onclick={() => createNote()}>Criar nota</button></div>{/if}
            </div>
          {:else}
            <div class="sidebar-scroll sidebar-search"><input type="search" bind:value={search} aria-label="Buscar notas" placeholder="Buscar notas" /><p>"frase", tag:, pasta:, anexo:</p><ul>{#each results as hit (hit.note.id)}<SearchResult {hit} onopen={openNote} />{/each}</ul>{#if results.length === 0}<div class="sidebar-empty"><p>{notes.length ? 'Nenhuma nota encontrada.' : 'Nenhuma nota ainda.'}</p>{#if notes.length}<button onclick={() => search = ''}>Limpar busca</button>{:else}<button onclick={() => createNote()}>Criar nota</button>{/if}</div>{/if}</div>
          {/if}
          <p class="sidebar-tip">Ctrl+O troca rápida · Ctrl+P comandos<br />No navegador, alguns atalhos podem ser reservados.</p>
        </aside>
        <button class="sidebar-resize" aria-label="Redimensionar barra lateral" title="Arraste ou use as setas" onpointerdown={startSidebarResize} onkeydown={(event) => { if (event.key === 'ArrowLeft') leftWidth = Math.max(190, leftWidth - 10); if (event.key === 'ArrowRight') leftWidth = Math.min(480, leftWidth + 10); }}></button>
      {:else}
        <button class="sidebar-reopen" title="Expandir barra lateral" aria-label="Expandir barra lateral esquerda" onclick={() => leftOpen = true}><PanelLeftOpen size={17} /></button>
      {/if}
      <div class="desktop-center">
        <div class="tab-strip" role="tablist" aria-label="Abas">
          {#each desktopTabs as tab (tab.key)}
            <div class={['tab-item', { active: activeTab === tab.key }]}>
              <button role="tab" aria-selected={activeTab === tab.key} title={tab.kind === 'graph' ? 'Gráfico' : notes.find((note) => note.id === tab.noteId)?.title ?? 'Nota'} onclick={() => activateTab(tab.key)}>{#if tab.kind === 'graph'}<Network size={15} /> Gráfico{:else}<FileText size={15} /> {notes.find((note) => note.id === tab.noteId)?.title ?? 'Nota'}{/if}</button>
              <button class="tab-close" aria-label={`Fechar aba ${tab.kind === 'graph' ? 'Gráfico' : notes.find((note) => note.id === tab.noteId)?.title ?? 'Nota'}`} title="Fechar aba (Ctrl+W)" onclick={() => closeTab(tab.key)}><X size={14} /></button>
            </div>
          {/each}
          <button class="right-toggle" title={rightOpen ? 'Recolher detalhes' : 'Mostrar detalhes'} aria-label={rightOpen ? 'Recolher detalhes' : 'Mostrar detalhes'} disabled={activeTab === 'graph'} onclick={() => rightOpen = !rightOpen}>{#if rightOpen}<PanelRightClose size={17} />{:else}<PanelRightOpen size={17} />{/if}</button>
        </div>
        <div class="desktop-content">
          {#if activeTab === 'graph'}{@render graphContent()}{:else}{@render noteContent()}{/if}
        </div>
      </div>
      {#if rightOpen && activeTab !== 'graph'}
        <button class="sidebar-resize sidebar-resize-right" aria-label="Redimensionar painel Detalhes" title="Arraste ou use as setas" onpointerdown={startRightResize} onkeydown={(event) => { if (event.key === 'ArrowLeft') rightWidth = Math.min(440, rightWidth + 10); if (event.key === 'ArrowRight') rightWidth = Math.max(210, rightWidth - 10); }}></button>
        <aside class="desktop-right" style:width={`${rightWidth}px`} aria-label="Detalhes da nota" in:fly={{ x: 12, duration: motionDuration(), opacity: 0 }} out:fly={{ x: 12, duration: motionDuration(), opacity: 0 }}>
          <header><strong>DETALHES</strong><button title="Recolher detalhes" aria-label="Recolher detalhes" onclick={() => rightOpen = false}><PanelRightClose size={17} /></button></header>
          {#if selected}
            <div class="right-scroll">
              <details open><summary>Backlinks ({incoming.length})</summary><ul>{#each incoming as note}<li><button onclick={(event) => openNote(note.id, event.ctrlKey || event.metaKey)}>{note.title}</button></li>{/each}</ul></details>
              <details open><summary>Links de saída ({outgoing.length})</summary><ul>{#each outgoing as title}<li><button onclick={(event) => openOrCreate(title, event.ctrlKey || event.metaKey)}>{title}</button></li>{/each}</ul></details>
              <details open><summary>Etiquetas ({currentTags.length})</summary><ul>{#each currentTags as tag}<li><span class="tag-label">{tag}</span></li>{/each}</ul></details>
              <AttachmentList refs={attachmentRefs} />
            </div>
          {/if}
        </aside>
      {/if}
    </div>
    {#if contextMenu}<button class="context-dismiss" aria-label="Fechar menu de contexto" onclick={() => contextMenu = null}></button><div class="context-menu" style:left={`${contextMenu.x}px`} style:top={`${contextMenu.y}px`}><button onclick={() => renameNote(contextMenu!.id)}>Renomear</button><button class="danger" onclick={() => deleteNoteById(contextMenu!.id)}><Trash2 size={15} /> Excluir…</button></div>{/if}
    {#if launcher}
      <div class="launcher-layer"><button class="launcher-dismiss" aria-label="Fechar janela" onclick={() => launcher = null}></button><dialog open class="launcher" aria-label={launcher === 'quick' ? 'Troca rápida' : 'Paleta de comandos'}><input type="search" bind:this={launcherInput} bind:value={launcherQuery} placeholder={launcher === 'quick' ? 'Abrir nota pelo título' : 'Digite um comando'} aria-label={launcher === 'quick' ? 'Buscar título' : 'Buscar comando'} />
        {#if launcher === 'quick'}<ul>{#each launcherNotes as note}<li><button onclick={(event) => { launcher = null; void openNote(note.id, event.ctrlKey || event.metaKey); }}>{note.title}</button></li>{/each}</ul>
        {:else}<ul>{#each [['new','Nova nota'],['today','Nota de hoje'],['graph','Abrir gráfico'],['files','Mostrar arquivos'],['search','Buscar notas'],['export','Exportar notas'],['import','Importar notas']] as command}{#if command[1].toLocaleLowerCase().includes(launcherQuery.toLocaleLowerCase())}<li><button onclick={() => runCommand(command[0])}>{command[1]}</button></li>{/if}{/each}</ul>{/if}
      </dialog></div>
    {/if}
  {:else if view === 'graph'}
    {@render graphContent()}
  {:else if view === 'files'}
    <section class="browser view-enter"><h1>Arquivos</h1>
      {#if notes.length === 0}<div class="empty"><p>Nenhuma nota ainda.</p><button onclick={() => createNote()}>Criar primeira nota</button></div>{/if}
      {#each folders as folder}<details open><summary>{folder || '/ raiz'}</summary><ul>{#each notes.filter((note) => note.folder === folder).sort((a, b) => a.title.localeCompare(b.title)) as note}<li><button onclick={() => openNote(note.id)}>{note.title}</button></li>{/each}</ul></details>{/each}
    </section>
  {:else if view === 'search'}
    <section class="browser view-enter"><h1>Busca</h1><input class="search-input" type="search" bind:value={search} placeholder="Título ou texto" aria-label="Buscar notas" /><p class="search-hint">Use "frase exata", tag:nome, pasta:nome ou anexo:nome.</p><ul>{#each results as hit (hit.note.id)}<SearchResult {hit} onopen={openNote} />{/each}</ul>{#if results.length === 0}<div class="empty search-empty"><p>{notes.length ? 'Nenhuma nota encontrada.' : 'Nenhuma nota ainda.'}</p>{#if notes.length}<button onclick={() => search = ''}>Limpar busca</button>{:else}<button onclick={() => createNote()}>Criar nota</button>{/if}</div>{/if}{#if results.length === 50}<p class="search-hint">Mostrando os primeiros 50 resultados. Refine a busca.</p>{/if}</section>
  {:else if selected}
    {@render noteContent()}
  {/if}

  {#if !desktop}<nav class="bottom-nav" aria-label="Navegação">
    <button title="Gráfico" aria-label="Gráfico" class={{ active: view === 'graph' }} onclick={() => view = 'graph'}><Network size={21} /><span>Gráfico</span></button>
    <button title="Arquivos" aria-label="Arquivos" class={{ active: view === 'files' }} onclick={() => view = 'files'}><FolderOpen size={21} /><span>Arquivos</span></button>
    <button title="Busca" aria-label="Busca" class={{ active: view === 'search' }} onclick={() => view = 'search'}><Search size={21} /><span>Busca</span></button>
    <button title="Nova nota" aria-label="Nova nota" onclick={() => createNote()}><Plus size={21} /><span>Nova</span></button>
    <button title="Nota de hoje" aria-label="Nota de hoje" onclick={createToday}><CalendarDays size={21} /><span>Hoje</span></button>
    <button title="Exportar notas" aria-label="Exportar notas" onclick={exportNotes}><Download size={21} /><span>Exportar</span></button>
    <button title="Importar notas" aria-label="Importar notas" onclick={() => importInput.click()}><Upload size={21} /><span>Importar</span></button>
  </nav>{/if}
  {#if preview && desktop}<NotePreview note={preview.note} x={preview.x} y={preview.y} />{/if}
  <input class="hidden-file" bind:this={importInput} type="file" accept="application/json,.json" onchange={importNotes} aria-label="Importar notas JSON" />
  <input class="hidden-file" bind:this={photoInput} type="file" accept="image/*" multiple onchange={addAttachments} aria-label="Escolher fotos" />
  <input class="hidden-file" bind:this={cameraInput} type="file" accept="image/*" capture="environment" onchange={addAttachments} aria-label="Usar câmera" />
  <input class="hidden-file" bind:this={fileInput} type="file" multiple onchange={addAttachments} aria-label="Escolher arquivos" />
</main>
