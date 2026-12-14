export const TIPOS_RELATO = [
  'Pedagógico / Rendimento',
  'Comportamental / Disciplinar',
  'Atendimento / Conversa',
  'Destaque Positivo',
  'Infraestrutura / Material',
] as const;
export type TipoRelato = (typeof TIPOS_RELATO)[number];

export interface RelatoRapido {
  id?: string;
  data: string; // YYYY-MM-DD
  turma_nome: string | null;
  alunos_envolvidos: string[];
  tipo: TipoRelato;
  resumo: string;
  relato_formal: string;
  encaminhamento: string | null;
  transcricao_bruta: string | null;
  created_at?: string;
}

export function dataBR(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

/** Texto limpo para WhatsApp / coordenação. */
export function formatarRelato(r: Pick<RelatoRapido, 'data' | 'turma_nome' | 'alunos_envolvidos' | 'tipo' | 'resumo' | 'relato_formal' | 'encaminhamento'>): string {
  const linhas = [
    `*REGISTRO ESCOLAR - ${dataBR(r.data)}*`,
    `*Turma:* ${r.turma_nome || 'Geral'}`,
  ];
  if (r.alunos_envolvidos.length) linhas.push(`*Aluno(s):* ${r.alunos_envolvidos.join(', ')}`);
  linhas.push(
    `*Tipo:* ${r.tipo}`,
    `*Resumo:* ${r.resumo}`,
    '',
    '*Relato:*',
    r.relato_formal,
    '',
    '*Encaminhamento:*',
    r.encaminhamento || 'Registro para acompanhamento docente.',
  );
  return linhas.join('\n');
}
