<script lang="ts">
  import { onMount } from 'svelte';
  import { Minus, Square, X } from '@lucide/svelte';

  interface NativeWindow {
    minimize(): Promise<void>;
    toggleMaximize(): Promise<void>;
    close(): Promise<void>;
  }
  type TauriWindow = Window & { __TAURI__?: { window: { getCurrentWindow(): NativeWindow } } };

  let enabled = $state(false);
  onMount(() => {
    enabled = /Windows/i.test(navigator.userAgent) && Boolean((window as TauriWindow).__TAURI__?.window);
  });

  function perform(action: keyof NativeWindow) {
    const nativeWindow = (window as TauriWindow).__TAURI__?.window.getCurrentWindow();
    if (nativeWindow) void nativeWindow[action]();
  }
</script>

{#if enabled}
  <div class="tauri-titlebar" data-tauri-drag-region>
    <span data-tauri-drag-region>OPENOTES</span>
    <div class="tauri-titlebar-controls">
      <button title="Minimizar" aria-label="Minimizar janela" onclick={() => perform('minimize')}><Minus size={15} /></button>
      <button title="Maximizar ou restaurar" aria-label="Maximizar ou restaurar janela" onclick={() => perform('toggleMaximize')}><Square size={13} /></button>
      <button class="titlebar-close" title="Fechar" aria-label="Fechar janela" onclick={() => perform('close')}><X size={16} /></button>
    </div>
  </div>
{/if}
