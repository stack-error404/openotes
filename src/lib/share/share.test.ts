import { describe, expect, it } from 'vitest';
import { fileName, noteFile, toLatin1 } from './index';

describe('encaminhar nota', () => {
  it('limpa o nome do arquivo', () => {
    expect(fileName('a/b: c?', 'pdf')).toBe('a-b- c-.pdf');
    expect(fileName('  ', 'txt')).toBe('nota.txt');
  });

  it('mantém acentos e troca o que o PDF não cobre', () => {
    expect(toLatin1('ação “x” — ok → 😀')).toBe('ação "x" - ok -> ?');
  });

  it('gera txt e pdf com o conteúdo', async () => {
    const note = { title: 'Programação', body: 'linha\n'.repeat(200) };
    const txt = await noteFile(note, 'txt');
    expect(await txt.text()).toContain('Programação\n\nlinha');
    const pdf = await noteFile(note, 'pdf');
    expect(pdf.name).toBe('Programação.pdf');
    const content = await pdf.text();
    expect(content.startsWith('%PDF')).toBe(true);
    expect(content.match(/\/Type \/Page\b/g)!.length).toBeGreaterThan(1);
  });
});
