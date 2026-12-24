<script lang="ts">
  import { onMount } from 'svelte';
  import { EditorState } from '@codemirror/state';
  import { EditorView, keymap, placeholder } from '@codemirror/view';
  import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
  import { markdown } from '@codemirror/lang-markdown';
  import { autocompletion, type CompletionContext } from '@codemirror/autocomplete';

  let { body = $bindable(), titles, onlink }: {
    body: string;
    titles: string[];
    onlink: (title: string) => void;
  } = $props();
  let host: HTMLDivElement;
  let view: EditorView;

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

  onMount(() => {
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: body,
        extensions: [
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          markdown(),
          autocompletion({ override: [complete], activateOnTyping: true }),
          placeholder('Escreva em Markdown…  [[ para vincular uma nota'),
          EditorView.lineWrapping,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) body = update.state.doc.toString();
          }),
          EditorView.domEventHandlers({
            click: (event, editor) => {
              const position = editor.posAtCoords({ x: event.clientX, y: event.clientY });
              if (position === null) return false;
              const line = editor.state.doc.lineAt(position);
              const offset = position - line.from;
              const re = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;
              for (const match of line.text.matchAll(re)) {
                const start = match.index ?? 0;
                if (offset >= start && offset <= start + match[0].length) {
                  onlink(match[1].trim());
                  return true;
                }
              }
              return false;
            },
          }),
          EditorView.theme({
            '&': { height: '100%', fontSize: '16px', color: 'var(--fg)', backgroundColor: 'var(--bg)' },
            '.cm-content': { fontFamily: 'var(--font-mono)', minHeight: '100%', padding: '16px' },
            '.cm-scroller': { overflow: 'auto', fontFamily: 'var(--font-mono)' },
            '.cm-gutters': { backgroundColor: 'var(--bg)', color: 'var(--muted)', border: 'none' },
            '.cm-cursor': { borderLeftColor: 'var(--green)' },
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
