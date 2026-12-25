<script lang="ts">
  import { onMount } from 'svelte';
  import { EditorState } from '@codemirror/state';
  import { EditorView, keymap, placeholder } from '@codemirror/view';
  import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
  import { markdown } from '@codemirror/lang-markdown';
  import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
  import { tags } from '@lezer/highlight';
  import { autocompletion, type CompletionContext } from '@codemirror/autocomplete';

  let { body = $bindable(), titles, onlink, onhover, desktop = false }: {
    body: string;
    titles: string[];
    onlink: (title: string, newTab?: boolean) => void;
    onhover?: (title: string | null, x: number, y: number) => void;
    desktop?: boolean;
  } = $props();
  let host: HTMLDivElement;
  let view: EditorView;
  const markdownHighlights = HighlightStyle.define([
    { tag: tags.heading1, color: 'var(--green)', fontSize: '1.5em', fontWeight: '700' },
    { tag: tags.heading2, color: 'var(--green)', fontSize: '1.3em', fontWeight: '700' },
    { tag: [tags.heading3, tags.heading4, tags.heading5, tags.heading6], color: 'var(--green)', fontSize: '1.12em', fontWeight: '600' },
    { tag: tags.strong, color: 'var(--fg)', fontWeight: '700' },
    { tag: tags.emphasis, color: 'var(--fg)', fontStyle: 'italic' },
    { tag: tags.monospace, color: 'var(--blue)', backgroundColor: 'var(--edge)' },
    { tag: [tags.link, tags.url], color: 'var(--blue)', textDecoration: 'underline' },
  ]);

  export function insertAtCursor(markdownText: string) {
    if (!view) return;
    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: markdownText },
      selection: { anchor: from + markdownText.length },
      scrollIntoView: true,
    });
    view.focus();
  }

  $effect(() => {
    const incoming = body;
    if (view && incoming !== view.state.doc.toString()) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: incoming } });
    }
  });

  function complete(context: CompletionContext) {
    const before = context.state.doc.sliceString(Math.max(0, context.pos - 100), context.pos);
    const match = /\[\[([^\]\n]*)$/.exec(before);
    if (!match) return null;
    const start = context.pos - match[1].length;
    const search = match[1].toLocaleLowerCase();
    return {
      from: start,
      options: titles.filter((title) => title.toLocaleLowerCase().includes(search)).slice(0, 30)
        .map((title) => ({ label: title, type: 'text', apply: `${title}]]` })),
    };
  }

  function linkAt(editor: EditorView, x: number, y: number): string | null {
    const position = editor.posAtCoords({ x, y });
    if (position === null) return null;
    const line = editor.state.doc.lineAt(position);
    const offset = position - line.from;
    const re = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;
    for (const match of line.text.matchAll(re)) {
      const start = match.index ?? 0;
      if (offset >= start && offset <= start + match[0].length) return match[1].split('#')[0].trim();
    }
    return null;
  }

  onMount(() => {
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: body,
        extensions: [
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          markdown(),
          ...(desktop ? [syntaxHighlighting(markdownHighlights)] : []),
          autocompletion({ override: [complete], activateOnTyping: true }),
          placeholder('Escreva em Markdown…  [[ para vincular uma nota'),
          EditorView.lineWrapping,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) body = update.state.doc.toString();
          }),
          EditorView.domEventHandlers({
            click: (event, editor) => {
              const title = linkAt(editor, event.clientX, event.clientY);
              if (title) { onlink(title, event.ctrlKey || event.metaKey); return true; }
              return false;
            },
            mousemove: (event, editor) => {
              if (onhover) onhover(linkAt(editor, event.clientX, event.clientY), event.clientX, event.clientY);
              return false;
            },
            mouseleave: () => { onhover?.(null, 0, 0); return false; },
          }),
          EditorView.theme({
            '&': { height: '100%', fontSize: '16px', color: 'var(--fg)', backgroundColor: 'var(--bg)' },
            '.cm-content': { fontFamily: 'var(--font-body)', minHeight: '100%', padding: '16px', caretColor: 'var(--green)' },
            '.cm-scroller': { overflow: 'auto', fontFamily: 'var(--font-mono)' },
            '.cm-gutters': { backgroundColor: 'var(--bg)', color: 'var(--muted)', border: 'none' },
            '.cm-cursor': { borderLeftColor: 'var(--green)', borderLeftWidth: '2px' },
            '&.cm-focused': { outline: 'none' },
            '.cm-selectionBackground': { backgroundColor: 'var(--edge) !important' },
            '.cm-tooltip': { backgroundColor: 'var(--bg)', color: 'var(--fg)', border: '1px solid var(--edge)' },
          }),
        ],
      }),
    });
    return () => view.destroy();
  });
</script>

<div class="markdown-editor" bind:this={host}></div>
