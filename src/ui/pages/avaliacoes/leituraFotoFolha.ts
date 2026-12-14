// ============================================================================
// Leitura de UMA foto de folha de respostas (folha inteira, com QR), usada
// tanto na correção folha a folha ("Galeria / arquivo") quanto na correção em
// lote ("Várias fotos"). Tudo local, sem IA:
//   foto -> canvas reduzido -> QR (confere a avaliação e a orientação) ->
//   endireita -> motor OMR -> respostas + imagem de conferência.
// ============================================================================

import { processarFolhaOMR, type MotivoFalhaOMR } from '../../../utils/omrEngine';
import { carregarFotoEmCanvas, lerQrDaFoto, girarCanvas } from '../../../utils/prepararFotoFolha';
import { discursivasNaFolha, marcaColunaDe, folhaV2, folhaV3 } from './geometriaFolha';
import type { Avaliacao } from './tiposCorretorProvas';
import { arredondar, valorPorQuestaoObjetiva } from './tiposCorretorProvas';

export const MENSAGENS_ERRO_OMR: Record<MotivoFalhaOMR, string> = {
  sem_objetivas: 'Esta avaliação não tem questões objetivas para ler.',
  ancoras_nao_encontradas: 'Não consegui localizar os 4 marcadores pretos ao redor da coluna de respostas. Fotografe a folha inteira, com boa luz e sem sombra sobre os marcadores.',
  geometria_invalida: 'Os marcadores foram encontrados mas ficaram alinhados de um jeito inválido (foto muito inclinada). Tente fotografar mais de frente.',
};

/** O QR da folha é "codigo" (formato antigo) ou "codigo|turma" (folha de uma turma). */
export function lerConteudoQr(lido: string): { codigo: string; turma: string } {
  const [codigo, turma] = lido.trim().split('|');
  return { codigo: (codigo || '').trim(), turma: (turma || '').trim() };
}

export type LeituraFoto =
  | {
      tipo: 'ok';
      respostas: Record<string, string>;
      confiancaPorQuestao: Record<string, number>;
      /** Coluna de bolhas endireitada, com as marcações lidas destacadas. */
      imagemConferencia: string;
      /** Turma que veio no QR ('' em folha antiga ou QR não lido). */
      turmaQr: string;
      qrEncontrado: boolean;
    }
  | { tipo: 'outra_avaliacao'; codigoLido: string }
  | { tipo: 'erro'; mensagem: string };

export async function lerFolhaDaFoto(file: File | Blob, avaliacao: Avaliacao): Promise<LeituraFoto> {
  const canvas = await carregarFotoEmCanvas(file);
  const qr = lerQrDaFoto(canvas);
  const qrLido = qr ? lerConteudoQr(qr.conteudo) : null;
  if (qrLido && qrLido.codigo !== avaliacao.codigo_avaliacao) {
    return { tipo: 'outra_avaliacao', codigoLido: qrLido.codigo };
  }

  const alternativas = avaliacao.alternativas?.length ? avaliacao.alternativas : ['A', 'B', 'C', 'D'];
  const params = {
    qtdObjetivas: avaliacao.quantidade_objetivas,
    qtdDiscursivas: discursivasNaFolha(avaliacao),
    alternativas,
    marcaColuna: marcaColunaDe(avaliacao),
    folhaV2: folhaV2(avaliacao),
    folhaV3: folhaV3(avaliacao),
  };
  const modo = folhaV3(avaliacao) ? 'coluna' : 'pagina';

  // Com QR: gira direto pra posição certa. Sem QR: tenta as 4 posições.
  const giros: Array<0 | 90 | 180 | 270> = qr ? [qr.giroParaEndireitar] : [0, 90, 270, 180];
  let resultado = processarFolhaOMR(girarCanvas(canvas, giros[0]), params, modo);
  for (let i = 1; i < giros.length && !resultado.ok; i++) {
    resultado = processarFolhaOMR(girarCanvas(canvas, giros[i]), params, modo);
  }
  if (!resultado.ok) {
    return { tipo: 'erro', mensagem: MENSAGENS_ERRO_OMR[resultado.motivo!] || 'Não foi possível ler as respostas desta foto.' };
  }
  return {
    tipo: 'ok',
    respostas: resultado.respostas,
    confiancaPorQuestao: resultado.confiancaPorQuestao,
    imagemConferencia: resultado.imagemRetificadaDataUrl || '',
    turmaQr: qrLido?.turma || '',
    qrEncontrado: !!qrLido,
  };
}

export interface NotaDaFolha {
  acertos: number; erros: number; brancas: number; ambiguas: number;
  notaObjetiva: number; notaDiscursiva: number; notaFinal: number; confianca: number;
}

/** Mesma conta da correção folha a folha (AvaliacaoCorrigir.calcular). */
export function calcularNotaDaFolha(avaliacao: Avaliacao, respostas: Record<string, string>, notaDiscursivaDigitada = 0): NotaDaFolha {
  let acertos = 0, erros = 0, brancas = 0, ambiguas = 0;
  for (let i = 1; i <= avaliacao.quantidade_objetivas; i++) {
    const marcada = respostas[String(i)];
    const correta = avaliacao.gabarito[String(i)];
    if (!marcada) brancas++;
    else if (marcada === 'AMBIGUA') ambiguas++;
    else if (marcada === correta) acertos++;
    else erros++;
  }
  const notaObjetiva = arredondar(acertos * valorPorQuestaoObjetiva(avaliacao));
  const maxDisc = avaliacao.valor_total_discursivas || 0;
  const notaDiscursiva = Math.min(arredondar(notaDiscursivaDigitada || 0), maxDisc);
  const maxTotal = (avaliacao.valor_total_objetivas || 0) + maxDisc;
  const notaFinal = Math.min(arredondar(notaObjetiva + notaDiscursiva), maxTotal);
  const confianca = avaliacao.quantidade_objetivas > 0 ? 1 - (ambiguas + brancas) / avaliacao.quantidade_objetivas : 1;
  return { acertos, erros, brancas, ambiguas, notaObjetiva, notaDiscursiva, notaFinal, confianca: arredondar(confianca, 2) };
}

export async function hashDoArquivo(file: File | Blob): Promise<string> {
  const buf = await file.arrayBuffer();
  const hash = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('');
}
