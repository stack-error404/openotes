<script lang="ts">
  import { FileText } from '@lucide/svelte';
  import { onDestroy } from 'svelte';
  import { attachmentStore } from '../attachments';
  import type { AttachmentRef } from '../attachments/types';

  type Item = { ref: AttachmentRef; url?: string; image?: boolean; state: 'loading' | 'ready' | 'unavailable' | 'too-large' };
  let { refs }: { refs: AttachmentRef[] } = $props();
  const cache = new Map<string, Omit<Item, 'ref'>>();
  let items = $state<Item[]>([]);
  let destroyed = false;

  function refresh() {
    items = refs.map((ref) => ({ ref, ...(cache.get(ref.id) ?? { state: 'loading' as const }) }));
  }

  async function load(ref: AttachmentRef) {
    cache.set(ref.id, { state: 'loading' });
    refresh();
    try {
      const blob = await attachmentStore.get(ref.id);
      if (!blob) {
        cache.set(ref.id, { state: 'unavailable' });
      } else if (blob.size > 10 * 1024 * 1024) {
        cache.set(ref.id, { state: 'too-large' });
      } else {
        const url = URL.createObjectURL(blob);
        if (destroyed || !refs.some((item) => item.id === ref.id)) {
          URL.revokeObjectURL(url);
          return;
        }
        cache.set(ref.id, { state: 'ready', url, image: blob.type.startsWith('image/') });
      }
    } catch {
      cache.set(ref.id, { state: 'unavailable' });
    }
    if (!destroyed) refresh();
  }

  function retry(ref: AttachmentRef) { void load(ref); }

  $effect(() => {
    const current = new Set(refs.map((ref) => ref.id));
    for (const [id, item] of cache) {
      if (!current.has(id)) {
        if (item.url) URL.revokeObjectURL(item.url);
        cache.delete(id);
      }
    }
    for (const ref of refs) if (!cache.has(ref.id)) void load(ref);
    refresh();
  });

  onDestroy(() => {
    destroyed = true;
    for (const item of cache.values()) if (item.url) URL.revokeObjectURL(item.url);
    cache.clear();
  });
</script>

{#if items.length}
  <details class="attachments-list">
    <summary>Anexos ({items.length})</summary>
    <ul>
      {#each items as item (item.ref.id)}
        <li>
          {#if item.url && item.image}<img src={item.url} alt="" loading="lazy" />{:else}<span class="attachment-icon"><FileText size={20} /></span>{/if}
          <span class="attachment-name">{item.ref.name}</span>
          {#if item.url}
            <a href={item.url} target="_blank" rel="noopener noreferrer" aria-label={`Abrir ${item.ref.name}`}>Abrir</a>
            <a href={item.url} download={item.ref.name} aria-label={`Baixar ${item.ref.name}`}>Baixar</a>
          {:else if item.state === 'too-large'}
            <span class="attachment-warning">Acima de 10 MB</span>
          {:else if item.state === 'unavailable'}
            <span class="attachment-warning">Indisponível offline</span><button onclick={() => retry(item.ref)}>Tentar novamente</button>
          {:else}
            <span class="attachment-warning">Carregando…</span>
          {/if}
        </li>
      {/each}
    </ul>
  </details>
{/if}
