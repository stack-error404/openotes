<script lang="ts">
  import { fly } from 'svelte/transition';
  import { Palette, X } from '@lucide/svelte';
  import { motionDuration } from './motion';

  let { themes, fonts, theme, font, ontheme, onfont }: {
    themes: string[][];
    fonts: string[][];
    theme: string;
    font: string;
    ontheme: (id: string) => void;
    onfont: (id: string) => void;
  } = $props();
  let open = $state(false);
  let root: HTMLDivElement;

  function outside(event: PointerEvent) {
    if (open && !root.contains(event.target as Node)) open = false;
  }
</script>

<svelte:window onpointerdown={outside} onkeydown={(event) => { if (event.key === 'Escape') open = false; }} />

<div bind:this={root}>
  <button class="trigger" title="Aparência" aria-label="Aparência" aria-expanded={open} onclick={() => open = !open}><Palette size={18} /></button>
  {#if open}
    <aside aria-label="Aparência" transition:fly={{ y: -6, duration: motionDuration(), opacity: 0 }}>
      <header><strong>APARÊNCIA</strong><button aria-label="Fechar aparência" onclick={() => open = false}><X size={16} /></button></header>
      <label>Tema<select value={theme} onchange={(event) => ontheme(event.currentTarget.value)}>{#each themes as [id, name]}<option value={id}>{name}</option>{/each}</select></label>
      <label>Fonte<select value={font} onchange={(event) => onfont(event.currentTarget.value)}>{#each fonts as [id, name]}<option value={id}>{name}</option>{/each}</select></label>
      <p>A escolha fica guardada neste aparelho.</p>
    </aside>
  {/if}
</div>

<style>
  .trigger { display: grid; place-items: center; min-width: 44px; min-height: 44px; }
  aside {
    position: fixed;
    z-index: 25;
    top: calc(env(safe-area-inset-top) + 58px);
    right: calc(env(safe-area-inset-right) + 12px);
    width: min(280px, calc(100vw - 24px));
    display: grid;
    gap: 12px;
    padding: 12px;
    background: var(--surface);
    border: 1px solid var(--separator);
    border-radius: 10px;
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.45);
    font: 13px var(--font-mono);
  }
  header { display: flex; align-items: center; justify-content: space-between; }
  header button { min-width: 44px; min-height: 44px; border: 0; background: none; }
  label { display: grid; gap: 4px; color: var(--muted); }
  select { min-height: 44px; width: 100%; max-width: none !important; padding: 0 8px; }
  p { margin: 0; color: var(--muted); font-size: 11px; }
</style>
