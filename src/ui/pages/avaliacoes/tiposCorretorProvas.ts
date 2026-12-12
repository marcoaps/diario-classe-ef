import { turmasDaSerie, turmasDasSeries } from '../../../domain/turmasEf';
// ============================================================================
// Tipos compartilhados do Corretor de Provas (Avaliacoes.tsx / AvaliacaoFolha.tsx
// / AvaliacaoCorrigir.tsx / AvaliacaoResultados.tsx). Antes cada tela tinha sua
// própria cópia da interface `Avaliacao`, ligeiramente diferente — isso é o
// que deixou passar o payload de QR sem `aluno_id` sem ninguém notar.
// ============================================================================

export const LAYOUT_VERSION = 1;
export const ALTERNATIVAS_PADRAO = ['A', 'B', 'C', 'D'] as const;

export interface AlternativaObjetiva {
  letra: string;
  texto: string;
}

export interface QuestaoObjetiva {
  numero: number;
  enunciado: string;
  alternativas: AlternativaObjetiva[];
}

export interface Avaliacao {
  id: string;
  /** Código curto e amigável (ex: "AV2026-0001") gerado sob demanda na
   * primeira vez que a folha-modelo é impressa -- é ISSO que vai dentro do QR
   * Code, nunca o `id` (uuid) puro. Null até a folha ser gerada pela 1ª vez. */
  codigo_avaliacao?: string | null;
  titulo: string;
  descricao: string | null;
  disciplina: string;
  turma_id: string;
  bimestre: string | null;
  data_prova: string | null;
  professor: string | null;
  observacoes: string | null;
  quantidade_objetivas: number;
  quantidade_discursivas: number;
  alternativas: string[];
  gabarito: Record<string, string>;
  valor_total_objetivas: number;
  valor_total_discursivas: number;
  questoes_objetivas: QuestaoObjetiva[];
  questoes_subjetivas: Record<string, string> | null;
  texto_apoio: string | null;
  layout_version: number;
  criado_em: string;
  /** Preenchidos quando a avaliação é publicada como Prova Online -- se já
   * tiver código, "Publicar" reaproveita em vez de criar uma prova nova
   * (evita gerar um código diferente a cada clique/recarregamento). */
  prova_online_id?: string | null;
  prova_online_codigo?: string | null;
  /** Prazo e desconto por atraso da prova impressa (sql/prova_impressa_prazo_atraso.sql). */
  prazo_integral?: string | null;
  faixas_atraso?: { dias: number; percentual: number }[] | null;
  /** campos legados, mantidos só para não quebrar leituras antigas */
  num_questoes?: number;
  valor_questao?: number;
}

export interface Aluno {
  id: string;
  nome: string;
  numero_chamada: number;
  /** Turma real do aluno — necessária quando a avaliação usa um GRUPO
   * (várias turmas), já que aí `avaliacao.turma_id` não é uma turma de
   * verdade e não dá pra usar pra rotular a folha do aluno. */
  turma_id?: string;
  token_acesso?: string;
}

/**
 * O Corretor de Provas normalmente usa uma turma só (`avaliacao.turma_id`
 * literal, ex: "7B"). Mas às vezes o mesmo gabarito vale pra várias turmas
 * de uma vez (ex: mesma prova pro 6º e 7º ano inteiros) — nesse caso
 * `turma_id` guarda um destes IDs de GRUPO em vez de uma turma real.
 */
export const GRUPOS_CORRETOR: { id: string; label: string; turmas: string[] }[] = [
  { id: 'GRUPO_6_7', label: '6º e 7º Ano', turmas: turmasDasSeries(['6', '7']) },
  { id: 'GRUPO_8_9', label: '8º e 9º Ano', turmas: turmasDasSeries(['8', '9']) },
];

/** Turmas reais cobertas por `turma_id` — devolve a própria turma se não for um grupo. */
export function turmasDoValor(turmaIdOuGrupo: string): string[] {
  const grupo = GRUPOS_CORRETOR.find(g => g.id === turmaIdOuGrupo);
  return grupo ? grupo.turmas : [turmaIdOuGrupo];
}

/**
 * Turmas oferecidas ao vincular uma prova corrigida a um aluno. A mesma prova
 * costuma valer pro ano inteiro mesmo cadastrada numa turma só (ex.:
 * "AVA-8ºanos" na 8A), então uma turma só abre todas as turmas do mesmo ano.
 */
export function turmasParaCorrigir(turmaIdOuGrupo: string): string[] {
  if (ehGrupoDeTurmas(turmaIdOuGrupo)) return turmasDoValor(turmaIdOuGrupo);
  const ano = turmaIdOuGrupo.match(/\d/)?.[0];
  const doAno = GRUPOS_CORRETOR.flatMap(g => g.turmas).filter(t => t.charAt(0) === ano);
  return [...new Set([turmaIdOuGrupo, ...doAno])].sort();
}

/** true se `turma_id` for um ID de grupo (não uma turma real). */
export function ehGrupoDeTurmas(turmaIdOuGrupo: string): boolean {
  return GRUPOS_CORRETOR.some(g => g.id === turmaIdOuGrupo);
}

/** Rótulo amigável pra exibir — o label do grupo, ou a própria turma. */
export function labelTurmaOuGrupo(turmaIdOuGrupo: string): string {
  return GRUPOS_CORRETOR.find(g => g.id === turmaIdOuGrupo)?.label || turmaIdOuGrupo;
}

/**
 * Conteúdo (não assinado) embutido no QR Code da folha. Por padrão é
 * individual (`aluno_id`/`folha_id` presentes, identifica o aluno sozinho).
 * Quando a folha usa CÓDIGO COMPARTILHADO POR TURMA (o professor abre mão da
 * identificação automática de propósito — ver AvaliacaoFolha.tsx), o mesmo
 * QR é reaproveitado em todas as folhas daquela turma e `aluno_id`/`folha_id`
 * ficam ausentes; a tela de correção então pede pra escolher o aluno na lista
 * já filtrada pra essa turma.
 */
export interface QrPayload {
  prova_id: string;
  turma_id: string;
  layout_version: number;
  aluno_id?: string;
  folha_id?: string;
}

/** O que de fato vai impresso no QR: payload + assinatura HMAC do backend. */
export interface QrAssinado {
  payload: QrPayload;
  assinatura: string;
}

export function valorPorQuestaoObjetiva(av: Pick<Avaliacao, 'valor_total_objetivas' | 'quantidade_objetivas'>): number {
  if (!av.quantidade_objetivas) return 0;
  return av.valor_total_objetivas / av.quantidade_objetivas;
}

export function arredondar(valor: number, casas = 1): number {
  const fator = Math.pow(10, casas);
  return Math.round(valor * fator) / fator;
}
