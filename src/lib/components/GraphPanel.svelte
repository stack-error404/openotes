<script lang="ts">
  import { fly } from 'svelte/transition';
  import { Settings, Sparkles, X } from '@lucide/svelte';
  import { motionDuration } from './motion';
  import type { GraphSettings } from '../graph/settings';
  import { defaultSettings, resetSettings } from '../graph/settings';

  let { settings = $bindable(), replay = $bindable(0) }: { settings: GraphSettings; replay: number } = $props();
  let open = $state(false);
  let newQuery = $state('');
  let newColor = $state('#39ff88');

  function updateFilters(key: keyof GraphSettings['filters'], value: string | boolean) {
    settings = { ...settings, filters: { ...settings.filters, [key]: value } };
  }
  function updateDisplay(key: keyof GraphSettings['display'], value: number) {
    settings = { ...settings, display: { ...settings.display, [key]: value } };
  }
  function resetDisplay() {
    const { elasticity, curvature, damping, brightness, repelForce } = defaultSettings.display;
    return { ...settings.display, elasticity, curvature, damping, brightness, repelForce };
  }
  function addGroup() {
    if (!newQuery.trim()) return;
    settings = { ...settings, groups: [...settings.groups, { query: newQuery.trim(), color: newColor }] };
    newQuery = '';
  }
  function changeGroup(index: number, key: 'query' | 'color', value: string) {
    settings = { ...settings, groups: settings.groups.map((group, i) => i === index ? { ...group, [key]: value } : group) };
  }
  function removeGroup(index: number) {
    settings = { ...settings, groups: settings.groups.filter((_, i) => i !== index) };
  }
</script>

<div class="graph-tools">
  <button aria-label="Repetir animação" title="Repetir animação" onclick={() => replay += 1}><Sparkles size={18} /></button>
  <button aria-label="Configurações do gráfico" title="Configurações do gráfico" aria-expanded={open} onclick={() => open = !open}><Settings size={18} /></button>
</div>
{#if open}
  <aside class="panel" aria-label="Configurações do gráfico" in:fly={{ x: 8, duration: motionDuration(), opacity: 0 }} out:fly={{ x: 8, duration: motionDuration(), opacity: 0 }}>
    <header><strong>GRÁFICO / CONFIGURAÇÕES</strong><button aria-label="Fechar configurações" onclick={() => open = false}><X size={16} /></button></header>
    <div class="scroll">
      <details open>
        <summary>Filtros</summary>
        <label>Busca<input type="search" value={settings.filters.query} oninput={(event) => updateFilters('query', event.currentTarget.value)} placeholder="Título, pasta ou etiqueta" /></label>
        <label class="check"><input type="checkbox" checked={settings.filters.showTags} onchange={(event) => updateFilters('showTags', event.currentTarget.checked)} />Etiquetas</label>
        <label class="check"><input type="checkbox" checked={settings.filters.showAttachments} onchange={(event) => updateFilters('showAttachments', event.currentTarget.checked)} />Anexos</label>
        <label class="check"><input type="checkbox" checked={settings.filters.existingOnly} onchange={(event) => updateFilters('existingOnly', event.currentTarget.checked)} />Apenas arquivos existentes</label>
        <label class="check"><input type="checkbox" checked={settings.filters.showOrphans} onchange={(event) => updateFilters('showOrphans', event.currentTarget.checked)} />Órfãos</label>
      </details>
      <details>
        <summary>Grupos</summary>
        {#each settings.groups as group, index}
          <div class="group">
            <label>Consulta<input aria-label="Consulta do grupo {index + 1}" value={group.query} oninput={(event) => changeGroup(index, 'query', event.currentTarget.value)} /></label>
            <label>Cor<input aria-label="Cor do grupo {index + 1}" type="color" value={group.color} oninput={(event) => changeGroup(index, 'color', event.currentTarget.value)} /></label>
            <button aria-label="Remover grupo {index + 1}" onclick={() => removeGroup(index)}>Remover</button>
          </div>
        {/each}
        <div class="group">
          <label>Consulta<input bind:value={newQuery} placeholder="tag:#nome ou título" /></label>
          <label>Cor<input type="color" bind:value={newColor} /></label>
          <button onclick={addGroup}>Criar novo grupo</button>
        </div>
      </details>
      <details>
        <summary>Tela</summary>
        <label>Tamanho dos pontos <output>{settings.display.nodeSize.toFixed(1)}</output><input type="range" min="0.5" max="3" step="0.1" value={settings.display.nodeSize} oninput={(event) => updateDisplay('nodeSize', Number(event.currentTarget.value))} /></label>
        <label>Espessura dos links <output>{settings.display.linkWidth.toFixed(1)}</output><input type="range" min="0.5" max="3" step="0.1" value={settings.display.linkWidth} oninput={(event) => updateDisplay('linkWidth', Number(event.currentTarget.value))} /></label>
        <label>Zoom dos rótulos <output>{settings.display.labelZoom.toFixed(1)}</output><input type="range" min="0.2" max="2" step="0.1" value={settings.display.labelZoom} oninput={(event) => updateDisplay('labelZoom', Number(event.currentTarget.value))} /></label>
      </details>
      <details>
        <summary>Física</summary>
        <label>Elasticidade <output>{settings.display.elasticity.toFixed(1)}</output><input type="range" min="0.3" max="2.5" step="0.1" value={settings.display.elasticity} oninput={(event) => updateDisplay('elasticity', Number(event.currentTarget.value))} /></label>
        <label>Curvatura <output>{settings.display.curvature.toFixed(1)}</output><input type="range" min="0" max="3" step="0.1" value={settings.display.curvature} oninput={(event) => updateDisplay('curvature', Number(event.currentTarget.value))} /></label>
        <label>Amortecimento <output>{settings.display.damping.toFixed(1)}</output><input type="range" min="0.3" max="2.5" step="0.1" value={settings.display.damping} oninput={(event) => updateDisplay('damping', Number(event.currentTarget.value))} /></label>
        <label>Brilho <output>{settings.display.brightness.toFixed(1)}</output><input type="range" min="0" max="2" step="0.1" value={settings.display.brightness} oninput={(event) => updateDisplay('brightness', Number(event.currentTarget.value))} /></label>
        <button onclick={() => settings = { ...settings, display: resetDisplay() }}>Restaurar física padrão</button>
      </details>
      <details>
        <summary>Forças</summary>
        <label>Centro <output>{settings.display.centerForce.toFixed(1)}</output><input type="range" min="0" max="3" step="0.1" value={settings.display.centerForce} oninput={(event) => updateDisplay('centerForce', Number(event.currentTarget.value))} /></label>
        <label>Repulsão <output>{settings.display.repelForce.toFixed(1)}</output><input type="range" min="0" max="3" step="0.1" value={settings.display.repelForce} oninput={(event) => updateDisplay('repelForce', Number(event.currentTarget.value))} /></label>
        <label>Links <output>{settings.display.linkForce.toFixed(1)}</output><input type="range" min="0" max="3" step="0.1" value={settings.display.linkForce} oninput={(event) => updateDisplay('linkForce', Number(event.currentTarget.value))} /></label>
        <label>Distância dos links <output>{settings.display.linkDistance.toFixed(1)}</output><input type="range" min="0.5" max="3" step="0.1" value={settings.display.linkDistance} oninput={(event) => updateDisplay('linkDistance', Number(event.currentTarget.value))} /></label>
      </details>
    </div>
    <footer><button onclick={() => settings = resetSettings()}>Restaurar padrões</button><button onclick={() => open = false}>Fechar</button></footer>
  </aside>
{/if}
