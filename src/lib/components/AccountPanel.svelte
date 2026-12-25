<script lang="ts">
  import { fly } from 'svelte/transition';
  import { X } from '@lucide/svelte';
  import { motionDuration } from './motion';
  import type { SyncStatus } from '../sync/types';

  let { status, onSignIn, onSignUp, onSignOut, onSyncNow }: {
    status: SyncStatus;
    onSignIn: (email: string, password: string) => Promise<void>;
    onSignUp: (email: string, password: string) => Promise<void>;
    onSignOut: () => Promise<void>;
    onSyncNow: () => Promise<void>;
  } = $props();
  let open = $state(false);
  let creating = $state(false);
  let email = $state('');
  let password = $state('');
  let busy = $state(false);
  let error = $state('');
  let info = $state('');

  const labels = {
    'signed-out': 'Local',
    offline: 'Offline',
    syncing: 'Sincronizando',
    synced: 'Sincronizado',
    error: 'Erro de sincronização',
  } as const;

  function readableError(value: unknown, fallback: string): string {
    const raw = value instanceof Error ? value.message : '';
    if (/invalid login|invalid credentials|email not confirmed/i.test(raw)) return 'E-mail ou senha incorretos, ou e-mail ainda não confirmado.';
    if (/already registered|already exists/i.test(raw)) return 'Este e-mail já tem uma conta.';
    if (/password.*short|weak password/i.test(raw)) return 'Use uma senha com pelo menos seis caracteres.';
    if (/fetch|network|offline/i.test(raw)) return 'Sem conexão. Confira sua internet e tente novamente.';
    return raw && !/https?:\/\//i.test(raw) ? raw : fallback;
  }

  async function authenticate() {
    error = '';
    info = '';
    if (!email.trim() || !password) { error = 'Informe e-mail e senha.'; return; }
    busy = true;
    try {
      if (creating) {
        await onSignUp(email.trim(), password);
        info = 'Conta criada. Se solicitado, confirme o e-mail antes de entrar.';
      } else {
        await onSignIn(email.trim(), password);
        info = 'Entrada concluída.';
      }
      password = '';
    } catch (cause) { error = readableError(cause, 'Não foi possível acessar a conta. Tente novamente.'); }
    finally { busy = false; }
  }

  async function sync() {
    error = '';
    busy = true;
    try { await onSyncNow(); }
    catch (cause) { error = readableError(cause, 'Não foi possível sincronizar. Tente novamente.'); }
    finally { busy = false; }
  }

  async function signOut() {
    error = '';
    busy = true;
    try { await onSignOut(); password = ''; info = 'Conta desconectada neste dispositivo.'; }
    catch (cause) { error = readableError(cause, 'Não foi possível sair da conta.'); }
    finally { busy = false; }
  }
</script>

<div class="account-control">
  <button class={['sync-trigger', { 'sync-error': status.state === 'error' }]} aria-label={`Conta: ${labels[status.state]}, ${status.pending} pendentes, ${status.conflicts} conflitos`} aria-expanded={open} onclick={() => open = !open}>
    <span class={['sync-dot', `state-${status.state}`]}></span>
    <span class="sync-label">{labels[status.state]}</span>
    {#if status.pending}<span class="sync-count" title="Alterações pendentes">{status.pending}</span>{/if}
    {#if status.conflicts}<span class="sync-conflicts" title="Cópias de conflito">!{status.conflicts}</span>{/if}
  </button>
  {#if open}
    <aside class="account-panel" aria-label="Conta e sincronização" in:fly={{ x: 8, duration: motionDuration(), opacity: 0 }} out:fly={{ x: 8, duration: motionDuration(), opacity: 0 }}>
      <header><strong>CONTA / SINCRONIZAÇÃO</strong><button title="Fechar" aria-label="Fechar painel de conta" onclick={() => open = false}><X size={17} /></button></header>
      <div class="account-content">
        <p class="sync-summary">{labels[status.state]} · {status.pending} pendente{status.pending === 1 ? '' : 's'} · {status.conflicts} conflito{status.conflicts === 1 ? '' : 's'}</p>
        {#if status.email}<p class="account-email">{status.email}</p>{/if}
        {#if status.message}<p class="account-message">{status.message}</p>{/if}
        {#if error}<p class="account-error" role="alert">{error}</p>{/if}
        {#if info}<p class="account-info" role="status">{info}</p>{/if}
        {#if status.state === 'signed-out'}
          <div class="auth-mode"><button class={{ chosen: !creating }} onclick={() => { creating = false; error = ''; }}>Entrar</button><button class={{ chosen: creating }} onclick={() => { creating = true; error = ''; }}>Criar conta</button></div>
          <form onsubmit={(event) => { event.preventDefault(); void authenticate(); }}>
            <label>E-mail<input type="email" bind:value={email} autocomplete="username" inputmode="email" required /></label>
            <label>Senha<input type="password" bind:value={password} autocomplete={creating ? 'new-password' : 'current-password'} required /></label>
            <button type="submit" disabled={busy}>{creating ? 'Criar conta' : 'Entrar'}</button>
          </form>
        {:else}
          <div class="account-actions"><button disabled={busy || status.state === 'syncing'} onclick={sync}>Sincronizar agora</button><button disabled={busy} onclick={signOut}>Sair</button></div>
        {/if}
      </div>
    </aside>
  {/if}
</div>
