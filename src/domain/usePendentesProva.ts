import { notaEfetiva } from './atrasoProva';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../data/supabase';
import { filtrarTransferenciasEfetivas, chaveNomeSituacao } from './situacaoAluno';
import { useRelatorioFrequencia, type Bimestre, type AlunoFrequencia } from './useRelatorioFrequencia';
import type { OrigemProva } from './resumoProvasTurma';

// Regra de quem precisa fazer a prova (papel/online) num bimestre — usada
// tanto na tela do professor (AlunosProva.tsx, com ações de liberar/exportar)
// quanto na página pública dos líderes de turma (LideresProva.tsx, só
// leitura). Extraído pra um lugar só pra nunca as duas telas divergirem.

// Aluno com MAIS de 2 dias de aula (4 presenças, já que cada dia conta em
// dobro — ver useRelatorioFrequencia.ts) no bimestre já cumpriu a prática e
// não precisa fazer a prova; com 2 dias ou menos, faz a prova.
export const LIMITE_PRESENCAS = 4;

// Alunos AEE têm um corte próprio, maior: com mais de 4 dias de aula (8
// presenças) no bimestre já cumpriram o suficiente e ficam dispensados; com
// menos, fazem a prova — não depende de PI/PP/PA (na prática, muitos AEE
// nunca têm participação marcada mesmo comparecendo, então esse sinal não
// era confiável).
export const LIMITE_PRESENCAS_AEE = 8;

// As 18 turmas de Educação Física do professor (mesma lista usada em
// GradeReport.tsx) — usada onde não há uma lista de turmas vinda do banco
// autenticado (ex.: páginas públicas, sem login).
export const TURMAS_PADRAO = ['6F', '7B', '7C', '7D', '7E', '7F', '8A', '8B', '8C', '8D', '8E', '8F', '9A', '9B', '9C', '9D', '9E', '9F'];

// "8ºD" (nome no app) e "8D" (banco/prova online) viram a mesma chave: "8D".
export function chaveTurma(t: string | null | undefined) { return String(t ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase(); }

export function normNome(s: string) { return s.toLowerCase().trim().normalize('NFD').replace(/[̀-ͯ]/g, ''); }

export type ProvaOnline = { id: string; titulo: string; turma_id?: string | null };
export type Envio = { prova_id: string; turma_id: string; aluno_numero: number | null; aluno_nome: string | null; nota: number | null; enviado_em?: string | null };
// Prova IMPRESSA já corrigida e vinculada a um aluno (tela "Correções
// realizadas"). Correções ainda anônimas (aluno_id nulo) não entram aqui.
export type AvaliacaoImpressa = { id: string; titulo: string; bimestre: string | null; valor_total_objetivas: number | null; valor_total_discursivas: number | null };
export type CorrecaoImpressa = { avaliacao_id: string; aluno_id: string; nota_final: number | null };

export type NotaDoDiario = { turma: string; bimestre: number; nome: string; nota: number | null; nota_ef: number | null };

// Todas as notas já gravadas no Diário. O Supabase devolve no máximo 1000
// linhas por consulta, e são 18 turmas x 4 bimestres: lê em páginas.
async function buscarNotasDoDiario(): Promise<NotaDoDiario[]> {
  const PAGINA = 1000;
  const todas: NotaDoDiario[] = [];
  for (let de = 0; ; de += PAGINA) {
    const { data, error } = await supabase.from('notas')
      .select('turma, bimestre, nome, nota, nota_ef')
      .or('nota.gt.0,nota_ef.gt.0')
      .order('turma').order('bimestre').order('nome')
      .range(de, de + PAGINA - 1);
    if (error) throw error;
    todas.push(...((data || []) as NotaDoDiario[]));
    if (!data || data.length < PAGINA) return todas;
  }
}

export interface ContextoPendentesProva {
  /** Notas já gravadas no Diário (quem tem nota não fica pendente). */
  notasDiario: NotaDoDiario[];
  nomesExcluidos: Set<string>; // transferidos/remanejados — turma|nome
  nomesTransferidos: Set<string>; // só os transferidos — turma|nome
  aeeNomes: Set<string>;
  provasOnline: ProvaOnline[];
  envios: Envio[];
  avaliacoesImpressas: AvaliacaoImpressa[];
  correcoesImpressas: CorrecaoImpressa[];
  /** Todas as buscas terminaram. */
  pronto?: boolean;
  /** Falha ao ler as provas ou os envios. */
  erro?: string | null;
  /** Rebusca as respostas da prova online e as notas (usado pelo Painel ao Vivo). */
  recarregarEnvios?: () => Promise<void>;
}

// Busca uma vez (independe de turma/bimestre) os dados compartilhados entre
// todas as turmas: quem é AEE, quem foi transferido/remanejado, e todas as
// provas online + respostas já enviadas.
export function useContextoPendentesProva(): ContextoPendentesProva {
  const [nomesExcluidos, setNomesExcluidos] = useState<Set<string>>(new Set());
  const [nomesTransferidos, setNomesTransferidos] = useState<Set<string>>(new Set());
  const [aeeNomes, setAeeNomes] = useState<Set<string>>(new Set());
  const [provasOnline, setProvasOnline] = useState<ProvaOnline[]>([]);
  const [envios, setEnvios] = useState<Envio[]>([]);
  const [avaliacoesImpressas, setAvaliacoesImpressas] = useState<AvaliacaoImpressa[]>([]);
  const [correcoesImpressas, setCorrecoesImpressas] = useState<CorrecaoImpressa[]>([]);

  const [notasDiario, setNotasDiario] = useState<NotaDoDiario[]>([]);

  const [terminadas, setTerminadas] = useState(0);
  const [erro, setErro] = useState<string | null>(null);

  const recarregarEnvios = useCallback(async () => {
    // Se a leitura falhar, mantém as notas que já estavam na tela.
    await buscarNotasDoDiario().then(setNotasDiario).catch(() => {});
    const { data: resp, error } = await supabase.from('respostas').select('*');
    if (error || !resp) return;
    setEnvios(resp.map((r: any) => ({ ...r, nota: notaEfetiva(r) })));
  }, []);

  useEffect(() => {
    const terminou = () => setTerminadas(n => n + 1);
    buscarNotasDoDiario().then(setNotasDiario).catch(e => setErro(e.message)).finally(terminou);
    (async () => {
      const { data: aee } = await supabase.from('alunos_especiais').select('nome');
      const { data: transf } = await supabase.from('notas').select('nome, turma, situacao, data_situacao').or('situacao.ilike.%transferi%,situacao.ilike.%remanej%');
      setAeeNomes(new Set<string>((aee || []).map((e: any) => normNome(e.nome))));
      const efetivas = filtrarTransferenciasEfetivas(transf || []);
      const chave = (e: any) => `${chaveTurma(e.turma)}|${normNome(e.nome)}`;
      setNomesExcluidos(new Set<string>(efetivas.map(chave)));
      // "Remanejado" na mesma turma vale mais: o aluno mudou de turma, não saiu
      // da escola (há linhas antigas de "Foi Transferido" nesses casos).
      const remanejados = new Set<string>(efetivas.filter((e: any) => /remanej/i.test(e.situacao)).map(chave));
      setNomesTransferidos(new Set<string>(efetivas.map(chave).filter(k => !remanejados.has(k))));
    })().finally(terminou);
    (async () => {
      const { data: provas, error: eProvas } = await supabase.from('provas').select('id, titulo, turma_id');
      const { data: resp, error: eResp } = await supabase.from('respostas').select('*');
      if (eProvas || eResp) setErro((eProvas || eResp)!.message);
      setProvasOnline(provas || []);
      // `nota` daqui em diante é a que vale (com o desconto por atraso).
      setEnvios((resp || []).map((r: any) => ({ ...r, nota: notaEfetiva(r) })));
    })().finally(terminou);
    // Provas impressas corrigidas e já vinculadas a um aluno. Na página
    // pública dos líderes (sem login) a RLS de avaliacoes_respostas não
    // libera leitura -- aí volta vazio e a página segue só com as online.
    (async () => {
      try {
        const { data: cor, error } = await supabase
          .from('avaliacoes_respostas')
          .select('avaliacao_id, aluno_id, nota_final')
          .not('aluno_id', 'is', null);
        if (error || !cor || cor.length === 0) return;
        const ids = Array.from(new Set(cor.map((c: any) => c.avaliacao_id)));
        const { data: avs } = await supabase
          .from('avaliacoes')
          .select('id, titulo, bimestre, valor_total_objetivas, valor_total_discursivas')
          .in('id', ids);
        setAvaliacoesImpressas((avs || []) as AvaliacaoImpressa[]);
        setCorrecoesImpressas(cor as CorrecaoImpressa[]);
      } catch { /* sem acesso: mantém só as provas online */ }
    })().finally(terminou);
  }, []);

  return { nomesExcluidos, nomesTransferidos, aeeNomes, provasOnline, envios, avaliacoesImpressas, correcoesImpressas, notasDiario, pronto: terminadas >= 4, erro, recarregarEnvios };
}

// Pra uma turma+bimestre, calcula quem precisa fazer a prova (farao), quem
// está dispensado pela presença (naoFarao) e quem já fez a prova -- online
// ou impressa já corrigida e vinculada (fizeramOnline, nome mantido; não
// entra em farao nem em naoFarao). Quem não fez mas já tem nota no Diário
// por outro caminho (lançamento, frequência, trabalho) vai pra comNota.
export function usePendentesProva(turmaId: string, bimestre: Bimestre, ctx: ContextoPendentesProva) {
  const { alunos: alunosBrutos, loading, erro } = useRelatorioFrequencia(turmaId, bimestre);
  const { nomesExcluidos, nomesTransferidos, aeeNomes, provasOnline, envios, avaliacoesImpressas, correcoesImpressas, notasDiario } = ctx;

  // Transferido/remanejado: exclui de vez, só vale na turma em que a situação
  // foi registrada (quem mudou de turma continua fazendo a prova na atual).
  // AEE não é excluído aqui — tem corte de presença próprio, ver isAEE abaixo.
  const turmaChave = chaveTurma(turmaId);
  const alunos = alunosBrutos.filter(a => {
    const n = normNome(a.nome);
    return !nomesExcluidos.has(n) && !nomesExcluidos.has(`${turmaChave}|${n}`);
  });

  // Fora de todas as contas de prova; só a lista completa em Word os mostra.
  const transferidos = alunosBrutos.filter(a => nomesTransferidos.has(`${turmaChave}|${normNome(a.nome)}`));

  const isAEE = (a: AlunoFrequencia) => aeeNomes.has(normNome(a.nome));
  const precisaFazerProva = (a: AlunoFrequencia) => a.presentes < (isAEE(a) ? LIMITE_PRESENCAS_AEE : LIMITE_PRESENCAS + 1);

  // Quem já enviou a prova online do bimestre, com a MAIOR nota entre as
  // tentativas (até 3, ver MAX_TENTATIVAS em ResponderProva.tsx) — mesma
  // regra usada em AvaliacaoResultados.tsx. O nome digitado tem prioridade:
  // se bater (mesmo parcialmente) com um aluno da turma, o nº de chamada é
  // ignorado. Sem nome reconhecível, vale o nº de chamada.
  const { notasOnline, origens, datas } = useMemo(() => {
    const re = new RegExp(String.raw`(^|\D)${bimestre}\s*[º°o]?\s*bim`, 'i');
    const provaIds = new Set(provasOnline.filter(p => re.test(p.titulo)).map(p => p.id));
    const turma = chaveTurma(turmaId);
    const tokens = (n: string) => normNome(n).split(/\s+/).filter(t => t.length > 1);
    const mapa = new Map<string, number | null>();
    const origens = new Map<string, Set<OrigemProva>>();
    // Horário do envio online mais recente de cada aluno (só informativo).
    const datas = new Map<string, string>();
    const registrar = (id: string, nota: number | null, origem: OrigemProva = 'online') => {
      origens.set(id, (origens.get(id) ?? new Set<OrigemProva>()).add(origem));
      const atual = mapa.get(id);
      if (!mapa.has(id) || (nota ?? -1) > (atual ?? -1)) mapa.set(id, nota);
    };
    const registrarOnline = (id: string, e: Envio) => {
      registrar(id, e.nota);
      if (e.enviado_em && (!datas.has(id) || e.enviado_em > datas.get(id)!)) datas.set(id, e.enviado_em);
    };
    for (const e of envios) {
      if (!provaIds.has(e.prova_id) || chaveTurma(e.turma_id) !== turma) continue;
      const digitado = tokens(e.aluno_nome || '');
      const porNome = digitado.length === 0 ? [] : alunosBrutos.filter(a => {
        const t = new Set(tokens(a.nome));
        return digitado.every(d => t.has(d));
      });
      const porNumero = alunosBrutos.filter(a => e.aluno_numero != null && a.numero_chamada != null && Number(a.numero_chamada) === e.aluno_numero);
      if (porNome.length === 1) registrarOnline(porNome[0].id, e);
      else if (porNome.length > 1) {
        const desempate = porNome.find(a => porNumero.some(n => n.id === a.id));
        if (desempate) registrarOnline(desempate.id, e);
      } else {
        // Sem nome reconhecível: usa o nº de chamada, mas só se o nome digitado
        // tiver alguma palavra em comum com o dono do número (evita excluir outro aluno).
        const sig = (t: string) => t.length > 2 && !['dos', 'das'].includes(t);
        porNumero.forEach(a => {
          const t = new Set(tokens(a.nome));
          if (digitado.length === 0 || digitado.some(d => sig(d) && t.has(d))) registrarOnline(a.id, e);
        });
      }
    }
    // Provas impressas corrigidas e vinculadas a um aluno desta turma, de uma
    // avaliação deste bimestre (campo bimestre; sem ele, o título). A nota
    // vai pra escala 0-10, a mesma da prova online; vale a maior das duas.
    const avsDoBim = new Map(avaliacoesImpressas
      .filter(a => (a.bimestre ? String(a.bimestre).trim() === String(bimestre) : re.test(a.titulo || '')))
      .map(a => [a.id, a]));
    const idsDaTurma = new Set(alunosBrutos.map(a => a.id));
    for (const c of correcoesImpressas) {
      const av = avsDoBim.get(c.avaliacao_id);
      if (!av || !idsDaTurma.has(c.aluno_id)) continue;
      const total = (av.valor_total_objetivas || 0) + (av.valor_total_discursivas || 0);
      const nota = c.nota_final == null ? null : total > 0 ? Math.round((c.nota_final / total) * 100) / 10 : c.nota_final;
      registrar(c.aluno_id, nota, 'impressa');
    }
    return { notasOnline: mapa, origens, datas };
  }, [provasOnline, envios, avaliacoesImpressas, correcoesImpressas, bimestre, turmaId, alunosBrutos]);

  const fizeramOnline = alunos
    .filter(a => precisaFazerProva(a) && notasOnline.has(a.id))
    .map(a => ({ ...a, nota: notasOnline.get(a.id) ?? null, enviado_em: datas.get(a.id) ?? null }));
  // A mesma nota que a tela Notas mostra (nota; sem ela, nota_ef). 0,0 não conta.
  const notaPorNome = new Map<string, number>();
  for (const n of notasDiario) {
    if (chaveTurma(n.turma) !== turmaChave || Number(n.bimestre) !== Number(bimestre)) continue;
    const valor = Number(n.nota ?? n.nota_ef ?? 0);
    const k = chaveNomeSituacao(n.nome);
    if (valor > (notaPorNome.get(k) ?? 0)) notaPorNome.set(k, valor);
  }
  const semProva = alunos.filter(a => precisaFazerProva(a) && !notasOnline.has(a.id));
  const comNota = semProva
    .filter(a => notaPorNome.has(chaveNomeSituacao(a.nome)))
    .map(a => ({ ...a, nota: notaPorNome.get(chaveNomeSituacao(a.nome))! }));
  const farao = semProva.filter(a => !notaPorNome.has(chaveNomeSituacao(a.nome)));
  const dispensados = alunos.filter(a => !precisaFazerProva(a));

  // Antes das notas chegarem, a lista mostraria como pendente quem já tem nota.
  return { loading: loading || ctx.pronto === false, erro, alunos, transferidos, isAEE, farao, comNota, dispensados, fizeramOnline, notasOnline, origens };
}
