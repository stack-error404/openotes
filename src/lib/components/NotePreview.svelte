<script lang="ts">
  import type { Note } from '../notes/types';

  let { note, x, y }: { note: Note; x: number; y: number } = $props();
  let left = $derived(Math.max(12, Math.min(x + 16, (typeof window === 'undefined' ? 1024 : window.innerWidth) - 332)));
  let top = $derived(Math.max(12, Math.min(y + 16, (typeof window === 'undefined' ? 768 : window.innerHeight) - 190)));
  let excerpt = $derived(note.body.trim().slice(0, 260));
</script>

<aside class="note-preview" style:left={`${left}px`} style:top={`${top}px`} aria-label={`Prévia de ${note.title}`}>
  <strong>{note.title}</strong>
  <small>{note.folder || '/ raiz'}</small>
  <p>{excerpt || 'Nota vazia.'}</p>
</aside>
