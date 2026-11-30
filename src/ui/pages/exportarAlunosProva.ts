// Exporta para Word (docx + file-saver) a lista de alunos que vão fazer a prova.
import {
  Document, Packer, Paragraph, Table, TableRow, TableCell, TextRun,
  WidthType, AlignmentType, BorderStyle, ShadingType, HeightRule,
} from 'docx';
import { saveAs } from 'file-saver';
import type { TipoSituacao } from '../../domain/resumoProvasTurma';

export interface AlunoProvaExport {
  numero_chamada?: number | null;
  nome: string;
  presentes: number;
}

const BORDA = { style: BorderStyle.SINGLE, size: 4, color: '999999' };
const BORDAS = { top: BORDA, bottom: BORDA, left: BORDA, right: BORDA };

type OpcoesCelula = {
  bold?: boolean; center?: boolean; fill?: string; corTexto?: string; keep?: boolean;
  italico?: boolean; riscado?: boolean; bordas?: typeof BORDAS;
  /** Sem espaço extra de parágrafo, para a turma caber numa folha. */
  compacta?: boolean;
};

function celula(texto: string, largura: number, opts: OpcoesCelula = {}) {
  return new TableCell({
    width: { size: largura, type: WidthType.DXA },
    borders: opts.bordas ?? BORDAS,
    margins: { top: opts.compacta ? 0 : 25, bottom: opts.compacta ? 0 : 25, left: 100, right: 100 },
    shading: opts.fill ? { type: ShadingType.CLEAR, fill: opts.fill, color: 'auto' } : undefined,
    children: [new Paragraph({
      alignment: opts.center ? AlignmentType.CENTER : AlignmentType.LEFT,
      spacing: opts.compacta ? { before: 0, after: 0, line: 240, lineRule: 'auto' } : undefined,
      children: [new TextRun({ text: texto, bold: opts.bold, italics: opts.italico, strike: opts.riscado, size: opts.compacta ? 21 : 22, color: opts.corTexto })],
    })],
  });
}

export interface TurmaProvaExport {
  turma: string;
  alunos: AlunoProvaExport[];
}

// Todas as turmas num único arquivo, uma tabela por turma. Margens de 0,5 cm e
// espaçamento mínimo; cada turma é mantida inteira (não quebra entre páginas) e
// o Word encaixa quantas couberem por página.
export async function exportarAlunosProvaWord(bimestre: number, turmas: TurmaProvaExport[]) {
  const W = [1100, 7800, 2430]; // soma 11330 (A4 com margens de 0,5 cm)
  const children: (Paragraph | Table)[] = [];

  turmas.forEach((t, idx) => {
    const cab = new TableRow({
      tableHeader: true,
      cantSplit: true,
      children: [
        celula('Nº', W[0], { bold: true, center: true, fill: 'D9EAD3', keep: true }),
        celula('Aluno', W[1], { bold: true, fill: 'D9EAD3', keep: true }),
        celula('Presenças', W[2], { bold: true, center: true, fill: 'D9EAD3', keep: true }),
      ],
    });
    const linhas = t.alunos.map((a, i) => { const keep = i < t.alunos.length - 1; return new TableRow({
      cantSplit: true,
      children: [
        celula(a.numero_chamada ? String(a.numero_chamada) : '', W[0], { center: true, keep }),
        celula(a.nome, W[1], { keep }),
        celula(String(a.presentes), W[2], { center: true, keep }),
      ],
    }); });
    if (idx > 0) children.push(new Paragraph({ spacing: { before: 0, after: 0, line: 160, lineRule: 'exact' as any }, children: [new TextRun({ text: '', size: 8 })] }));
    children.push(
      new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, spacing: { before: 0, after: 60 },
        children: [new TextRun({ text: 'Alunos que vão fazer a prova de Educação Física', bold: true, size: 30 })] }),
      new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, spacing: { before: 0, after: 80 },
        children: [new TextRun({ text: `Turma: ${t.turma}  •  ${bimestre}º Bimestre`, size: 24 })] }),
      new Table({ width: { size: 11330, type: WidthType.DXA }, columnWidths: W, rows: [cab, ...linhas] }),
    );
  });

  const doc = new Document({
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 283, bottom: 283, left: 283, right: 283 } } },
      children,
    }],
  });

  const blob = await Packer.toBlob(doc);
  saveAs(blob, `Alunos_Prova_${bimestre}Bim_TODAS.docx`);
}

// Lista completa da turma (todos os alunos, não só quem vai fazer a prova),
// com a situação de cada um — mesmo formato usado na página pública dos
// líderes de turma. Pensada pra imprimir e levar na sala na hora de aplicar
// a prova em papel pra quem não consegue acessar pelo celular.
export interface AlunoSituacaoExport {
  numero_chamada?: number | null;
  nome: string;
  situacao: string; // "Pendente" | "Dispensado" | nota formatada (ex.: "9,5")
  corFundo: string; // cor de fundo da célula de situação (hex sem #)
  corTexto?: string; // cor do texto da célula de situação (hex sem #)
}

export interface TurmaSituacaoExport {
  turma: string;
  alunos: AlunoSituacaoExport[];
}

export async function exportarTurmaCompletaWord(bimestre: number, turmas: TurmaSituacaoExport[]) {
  const W = [1100, 6900, 3330]; // soma 11330 (A4 com margens de 0,5 cm)
  const children: (Paragraph | Table)[] = [];

  turmas.forEach((t, idx) => {
    const cab = new TableRow({
      tableHeader: true,
      cantSplit: true,
      children: [
        celula('Nº', W[0], { bold: true, center: true, fill: 'D9EAD3', keep: true }),
        celula('Aluno', W[1], { bold: true, fill: 'D9EAD3', keep: true }),
        celula('Situação', W[2], { bold: true, center: true, fill: 'D9EAD3', keep: true }),
      ],
    });
    const linhas = t.alunos.map((a, i) => { const keep = i < t.alunos.length - 1; return new TableRow({
      cantSplit: true,
      children: [
        celula(a.numero_chamada ? String(a.numero_chamada) : '', W[0], { center: true, keep }),
        celula(a.nome, W[1], { keep }),
        celula(a.situacao, W[2], { center: true, bold: true, fill: a.corFundo, corTexto: a.corTexto, keep }),
      ],
    }); });
    if (idx > 0) children.push(new Paragraph({ spacing: { before: 0, after: 0, line: 160, lineRule: 'exact' as any }, children: [new TextRun({ text: '', size: 8 })] }));
    children.push(
      new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, spacing: { before: 0, after: 60 },
        children: [new TextRun({ text: 'Situação da turma — Prova de Educação Física', bold: true, size: 30 })] }),
      new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, spacing: { before: 0, after: 80 },
        children: [new TextRun({ text: `Turma: ${t.turma}  •  ${bimestre}º Bimestre`, size: 24 })] }),
      new Table({ width: { size: 11330, type: WidthType.DXA }, columnWidths: W, rows: [cab, ...linhas] }),
    );
  });

  const doc = new Document({
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 283, bottom: 283, left: 283, right: 283 } } },
      children,
    }],
  });

  const blob = await Packer.toBlob(doc);
  saveAs(blob, `Situacao_Prova_${bimestre}Bim_TODAS.docx`);
}

// Lista para aplicar a prova impressa: a turma inteira com a situação de cada
// aluno. Todas as turmas num arquivo, uma turma por folha.
export interface TurmaImpressaExport {
  turma: string;
  alunos: { numero_chamada?: number | null; nome: string; situacao: string; tipo: TipoSituacao; nota: number | null }[];
}

// Quem vai fazer a prova é o destaque: fundo escuro, legível também em preto e branco.
const ESTILO_SITUACAO: Record<TipoSituacao, { fill?: string; corTexto?: string; bold?: boolean }> = {
  fazer: { fill: '0B6B3A', corTexto: 'FFFFFF', bold: true },
  fez: { fill: 'D9EAD3' },
  dispensado: { fill: 'EDEDED' },
  outro: {},
  transferido: { fill: 'FBE3E1', corTexto: '8A1C12', bold: true },
};

// Impressora monocromática: sem fundos nem cinzas (saem manchados). A diferença
// vem de moldura grossa e maiúsculas em quem faz a prova, e risco no transferido.
const todos = (b: { style: typeof BORDA.style; size: number; color: string }) => ({ top: b, bottom: b, left: b, right: b });
const BORDAS_PB = todos({ style: BorderStyle.SINGLE, size: 4, color: '000000' });
const MOLDURA_PB = todos({ style: BorderStyle.SINGLE, size: 12, color: '000000' });

/** Caixa abaixo da lista com a quantidade de alunos marcados para fazer a prova. */
function totalNaProva(total: number, pretoEBranco: boolean) {
  const linha = { style: BorderStyle.SINGLE, size: 6, color: pretoEBranco ? '000000' : '999999', space: 4 };
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 200, after: 0, line: 240, lineRule: 'auto' },
    indent: { left: 100, right: 100 },
    border: { top: linha, bottom: linha, left: linha, right: linha },
    children: [new TextRun({ text: `Número total de alunos que realizarão a prova: ${total}`, size: 26, color: pretoEBranco ? '000000' : '444444' })],
  });
}

export function montarProvaImpressaDoc(turmas: TurmaImpressaExport[], pretoEBranco = false) {
  const W = [800, 6200, 3330, 1000]; // soma 11330 (A4 com margens de 0,5 cm)
  const children: (Paragraph | Table)[] = [];

  const bordas = pretoEBranco ? BORDAS_PB : BORDAS;
  const topo: OpcoesCelula = { bold: true, keep: true, compacta: true, bordas, fill: pretoEBranco ? undefined : 'D9EAD3' };

  turmas.forEach((t, idx) => {
    const cab = new TableRow({
      tableHeader: true,
      cantSplit: true,
      children: [
        celula('Nº', W[0], { ...topo, center: true }),
        celula('Aluno', W[1], topo),
        celula('Situação', W[2], { ...topo, center: true }),
        celula('Nota', W[3], { ...topo, center: true }),
      ],
    });
    const linhas = t.alunos.map(a => {
      const fazer = a.tipo === 'fazer';
      const saiu = a.tipo === 'transferido';
      // Até a última linha fica presa ao que vem depois: o total não sobra sozinho noutra folha.
      const base: OpcoesCelula = { keep: true, bordas, compacta: true };
      const situacao: OpcoesCelula = !pretoEBranco ? ESTILO_SITUACAO[a.tipo]
        : fazer ? { bold: true, bordas: MOLDURA_PB } : { italico: saiu };
      return new TableRow({
        cantSplit: true,
        height: { value: 320, rule: HeightRule.ATLEAST },
        children: [
          celula(a.numero_chamada ? String(a.numero_chamada) : '', W[0], { ...base, center: true }),
          celula(a.nome, W[1], { ...base, bold: fazer, italico: saiu && pretoEBranco, riscado: saiu && pretoEBranco,
            corTexto: saiu && !pretoEBranco ? '6B6B6B' : undefined }),
          celula(pretoEBranco && fazer ? a.situacao.toUpperCase() : a.situacao, W[2], { ...base, center: true, ...situacao }),
          celula(a.nota != null ? a.nota.toFixed(1).replace('.', ',') : fazer ? '' : '—', W[3], { ...base, center: true, bold: true }),
        ],
      });
    });
    // Título (com o código da turma, para saber de quem é a folha) e onde entregar.
    children.push(
      new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, pageBreakBefore: idx > 0, spacing: { before: 0, after: 40, line: 240, lineRule: 'auto' },
        children: [new TextRun({ text: `Prova de Educação Física: situação da turma ${t.turma}`, bold: true, size: 30 })] }),
      new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, spacing: { before: 0, after: 80, line: 240, lineRule: 'auto' },
        children: [new TextRun({ text: 'Após resolver, entregue no armário do Prof. Marco (sala dos professores) ou ao líder de sala.', size: 22 })] }),
      new Table({ width: { size: 11330, type: WidthType.DXA }, columnWidths: W, rows: [cab, ...linhas] }),
      totalNaProva(t.alunos.filter(a => a.tipo === 'fazer').length, pretoEBranco),
    );
  });

  return new Document({
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 283, bottom: 283, left: 283, right: 283 } } },
      children,
    }],
  });
}

export async function exportarProvaImpressaWord(bimestre: number, turmas: TurmaImpressaExport[], pretoEBranco = false) {
  const quando = new Date();
  const blob = await Packer.toBlob(montarProvaImpressaDoc(turmas, pretoEBranco));
  const dia = `${String(quando.getDate()).padStart(2, '0')}-${String(quando.getMonth() + 1).padStart(2, '0')}`;
  saveAs(blob, `Prova_Impressa_${bimestre}Bim_${dia}${pretoEBranco ? '_PB' : ''}.docx`);
}
