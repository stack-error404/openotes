<script lang="ts">
  import type { SearchHit } from '../search/types';

  let { hit, onopen }: { hit: SearchHit; onopen: (id: string, newTab?: boolean) => void } = $props();
  let parts = $derived.by(() => {
    const result: { text: string; highlighted: boolean }[] = [];
    const snippet = hit.snippet;
    const ranges = [...hit.ranges].sort((a, b) => a[0] - b[0]);
    let cursor = 0;
    for (const [rawStart, rawEnd] of ranges) {
      const start = Math.max(cursor, Math.min(snippet.length, rawStart));
      const end = Math.max(start, Math.min(snippet.length, rawEnd));
      if (start > cursor) result.push({ text: snippet.slice(cursor, start), highlighted: false });
      if (end > start) result.push({ text: snippet.slice(start, end), highlighted: true });
      cursor = end;
    }
    if (cursor < snippet.length) result.push({ text: snippet.slice(cursor), highlighted: false });
    return result;
  });
</script>

<li class="search-hit">
  <button onclick={(event) => onopen(hit.note.id, event.ctrlKey || event.metaKey)}>
    <strong>{hit.note.title}</strong><small>{hit.note.folder || '/ raiz'}</small>
    {#if hit.snippet}<span class="snippet">{#each parts as part}{#if part.highlighted}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}</span>{/if}
  </button>
</li>
