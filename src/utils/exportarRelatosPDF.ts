import jsPDF from 'jspdf';
import { dataBR, type RelatoRapido } from './formatarRelato';

// Remove o que a fonte padrão do jsPDF não desenha (emojis etc.), mantendo acentos latinos.
const limpar = (s: string) => s.replace(/[^\u0000-ÿ–—‘-”•]/g, '');

/** Ficha individual (1 relato) ou relatório consolidado (vários relatos) em A4. */
export function exportarRelatosPDF(relatos: RelatoRapido[], titulo = 'Registro Escolar'): void {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const m = 15;
  const largura = W - m * 2;
  let y = 0;

  const cabecalho = () => {
    doc.setFillColor(15, 50, 100);
    doc.rect(0, 0, W, 22, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
    doc.text('E.E. Instituto Odilon Pratagi', m, 9);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(11);
    doc.text(limpar(`${titulo} - Educacao Fisica`), m, 16);
    doc.setTextColor(20, 20, 20);
    y = 32;
  };
  const garantir = (altura: number) => { if (y + altura > H - 20) { doc.addPage(); cabecalho(); } };
  const bloco = (rotulo: string, texto: string) => {
    garantir(12);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
    doc.text(rotulo, m, y); y += 5;
    doc.setFont('helvetica', 'normal');
    for (const linha of doc.splitTextToSize(limpar(texto), largura) as string[]) {
      garantir(5); doc.text(linha, m, y); y += 5;
    }
    y += 2;
  };

  cabecalho();
  relatos.forEach((r, i) => {
    garantir(40);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
    doc.text(limpar(`${relatos.length > 1 ? `${i + 1}. ` : ''}${r.resumo}`), m, y, { maxWidth: largura });
    y += (doc.splitTextToSize(limpar(r.resumo), largura) as string[]).length * 5 + 1;
    doc.setFontSize(9); doc.setTextColor(90, 90, 90);
    doc.text(limpar(`${dataBR(r.data)}  |  Turma: ${r.turma_nome || 'Geral'}  |  ${r.tipo}`), m, y);
    doc.setTextColor(20, 20, 20); y += 6; doc.setFontSize(10);
    if (r.alunos_envolvidos.length) bloco('Aluno(s) envolvido(s):', r.alunos_envolvidos.join(', '));
    bloco('Relato:', r.relato_formal);
    bloco('Encaminhamento:', r.encaminhamento || 'Registro para acompanhamento docente.');
    if (relatos.length > 1) { garantir(4); doc.setDrawColor(200); doc.line(m, y, W - m, y); y += 7; }
  });

  if (relatos.length === 1) {
    garantir(30); y = Math.max(y + 12, H - 45);
    doc.setDrawColor(60);
    doc.line(m, y, m + 75, y); doc.line(W - m - 75, y, W - m, y);
    doc.setFontSize(9);
    doc.text('Professor(a)', m, y + 5); doc.text('Coordenacao / Responsavel', W - m - 75, y + 5);
  }

  const total = doc.getNumberOfPages();
  for (let p = 1; p <= total; p++) {
    doc.setPage(p); doc.setFontSize(8); doc.setTextColor(120);
    doc.text(`Pagina ${p}/${total}`, W - m, H - 8, { align: 'right' });
  }
  doc.save(`relatos-${new Date().toISOString().slice(0, 10)}.pdf`);
}
