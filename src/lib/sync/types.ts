export type SyncState = 'signed-out' | 'offline' | 'syncing' | 'synced' | 'error';

export interface SyncStatus {
  state: SyncState;
  email?: string;
  /** Alterações locais ainda não enviadas. */
  pending: number;
  lastSyncAt?: number;
  /** Mensagem em português para o usuário. */
  message?: string;
  /** Quantas cópias de conflito foram criadas na última sincronização. */
  conflicts: number;
}

export interface SyncClient {
  /** Chama o listener já com o estado atual; devolve a função para cancelar. */
  subscribe(listener: (status: SyncStatus) => void): () => void;
  /** Disparado quando notas locais mudam por causa do servidor. */
  onRemoteChange(listener: () => void): () => void;
  signIn(email: string, password: string): Promise<void>;
  signUp(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  /** Seguro chamar a qualquer hora; chamadas simultâneas são unificadas. */
  syncNow(): Promise<void>;
  /** Avisa que houve edição local (sincroniza com atraso curto). */
  notifyLocalChange(): void;
}

/** src/lib/sync/index.ts: export const syncClient: SyncClient */
