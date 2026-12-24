/**
 * Anexo é imutável. A nota o referencia no Markdown como
 *   [nome.ext](anexo:ID)
 * então não há tabela de metadados: o nome vive no texto.
 * No Storage: bucket "openotes", caminho "<userId>/<ID>".
 */
export interface AttachmentRef {
  id: string;
  name: string;
}

export interface AttachmentStore {
  /** Guarda localmente (funciona offline) e devolve a referência. Máx. 10 MB. */
  add(file: File): Promise<AttachmentRef>;
  /** Local primeiro; senão baixa do servidor e guarda. undefined se indisponível. */
  get(id: string): Promise<Blob | undefined>;
  countPending(): Promise<number>;
  /** Envia os pendentes; chamado pela sincronização. Nunca apaga nada. */
  uploadPending(): Promise<void>;
}

/** src/lib/attachments/index.ts: export const attachmentStore; export parseAttachments(body): AttachmentRef[]; export attachmentMarkdown(ref): string */
