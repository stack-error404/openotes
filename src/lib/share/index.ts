import type { Note } from '../notes/types';

export type ShareFormat = 'txt' | 'pdf';

/** Carregado sob demanda: o gerador de PDF é pesado. */
export const loadPdf = () => import('jspdf');

export function fileName(title: string, format: ShareFormat): string {
  const safe = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').trim().slice(0, 80);
  return `${safe || 'nota'}.${format}`;
}

export function noteText(note: Pick<Note, 'title' | 'body'>): string {
  return `${note.title}\n\n${note.body}\n`;
}

/** As fontes padrão do PDF só cobrem Latin-1: troca o que dá e marca o resto com "?". */
export function toLatin1(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/•/g, '-')
    .replace(/→/g, '->')
    .replace(/\t/g, '    ')
    .replace(/\r/g, '')
    .replace(/[^\n\x20-\x7e\xa0-\xff]/gu, '?');
}

export async function noteFile(
  note: Pick<Note, 'title' | 'body'>,
  format: ShareFormat,
): Promise<File> {
  const name = fileName(note.title, format);
  if (format === 'txt') {
    // BOM para o Bloco de Notas e outros leitores reconhecerem os acentos.
    return new File(['\ufeff', noteText(note)], name, { type: 'text/plain;charset=utf-8' });
  }
  const { jsPDF } = await loadPdf();
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const margin = 18;
  const width = pdf.internal.pageSize.getWidth() - margin * 2;
  const bottom = pdf.internal.pageSize.getHeight() - margin;
  let y = margin;
  const write = (text: string, size: number, bold: boolean) => {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal');
    pdf.setFontSize(size);
    const lineHeight = size * 0.5;
    for (const line of pdf.splitTextToSize(toLatin1(text), width) as string[]) {
      if (y + lineHeight > bottom) {
        pdf.addPage();
        y = margin;
      }
      y += lineHeight;
      pdf.text(line, margin, y);
    }
  };
  write(note.title, 18, true);
  y += 4;
  write(note.body, 11, false);
  return new File([pdf.output('blob')], name, { type: 'application/pdf' });
}

/** Abre a folha de compartilhamento quando o navegador permite (exige HTTPS); senão, baixa. */
export async function sendFile(file: File): Promise<'shared' | 'downloaded' | 'cancelled'> {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return 'shared';
    } catch (error) {
      if ((error as Error).name === 'AbortError') return 'cancelled';
    }
  }
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = file.name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return 'downloaded';
}
