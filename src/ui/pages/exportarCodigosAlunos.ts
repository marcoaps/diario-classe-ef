// Folha de códigos pessoais da prova online, uma faixa por aluno para recortar.
import {
  Document, Packer, Paragraph, Table, TableRow, TableCell, TextRun,
  WidthType, BorderStyle, AlignmentType, VerticalAlign, HeightRule,
} from 'docx';
import { saveAs } from 'file-saver';

export interface TurmaCodigos {
  turma: string;
  alunos: { numero: number; nome: string; codigo: string }[];
}

const CORTE = { style: BorderStyle.DASHED, size: 6, color: '777777' };
const BORDAS = { top: CORTE, bottom: CORTE, left: CORTE, right: CORTE };

function celula(largura: number, linhas: Paragraph[]) {
  return new TableCell({
    width: { size: largura, type: WidthType.DXA },
    borders: BORDAS,
    verticalAlign: VerticalAlign.CENTER,
    margins: { top: 60, bottom: 60, left: 140, right: 140 },
    children: linhas,
  });
}

const linha = (texto: string, opts: { size?: number; bold?: boolean; font?: string; center?: boolean } = {}) =>
  new Paragraph({
    alignment: opts.center ? AlignmentType.CENTER : AlignmentType.LEFT,
    spacing: { before: 0, after: 0 },
    children: [new TextRun({ text: texto, size: opts.size ?? 22, bold: opts.bold, font: opts.font })],
  });

export async function exportarCodigosAlunosWord(turmas: TurmaCodigos[]) {
  const W = [7600, 2900]; // A4 com margens de 1,25 cm
  const children: (Paragraph | Table)[] = [];

  turmas.forEach((t, i) => {
    children.push(new Paragraph({
      pageBreakBefore: i > 0,
      spacing: { after: 120 },
      children: [new TextRun({ text: `Códigos da prova online · ${t.turma} (recorte e entregue a cada aluno)`, bold: true, size: 24 })],
    }));
    children.push(new Table({
      width: { size: W[0] + W[1], type: WidthType.DXA },
      columnWidths: W,
      rows: t.alunos.map(a => new TableRow({
        cantSplit: true,
        height: { value: 740, rule: HeightRule.ATLEAST },
        children: [
          celula(W[0], [
            linha(`${t.turma} · nº ${a.numero} · ${a.nome}`, { bold: true }),
            linha('Seu código pessoal da prova online. Não passe para ninguém.', { size: 17 }),
          ]),
          celula(W[1], [linha(a.codigo, { size: 36, bold: true, font: 'Consolas', center: true })]),
        ],
      })),
    }));
  });

  const doc = new Document({
    styles: { default: { document: { run: { font: 'Arial' } } } },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 700, bottom: 700, left: 700, right: 700 } } },
      children,
    }],
  });
  saveAs(await Packer.toBlob(doc), `Codigos-prova-online-${turmas.map(t => t.turma).join('-')}.docx`);
}
