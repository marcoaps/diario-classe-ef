import { createClient } from '@supabase/supabase-js';
import { v4 as uuidv4 } from 'uuid';
import type { Participacao } from '../domain/frequenciaPontos';
import type { InscricaoInterclasses } from '../domain/interclasses';
import { criarFetchComCache, limparCacheLeitura } from './cacheLeitura';
import { nomeNasNotas } from '../domain/nomeNasNotas';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || 'https://rsifjxeqitgiecqwvien.supabase.co';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_Vw7h5WZ5BF-GzaAM0hOECg_TMjwdiby';

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
  global: { fetch: criarFetchComCache(supabaseAnonKey) },
});

// Cache de leitura offline é do professor logado: some ao sair.
supabase.auth.onAuthStateChange(evento => { if (evento === 'SIGNED_OUT') limparCacheLeitura(); });

export async function salvarChamada(
  registros: { aluno_id: string; data: string; presente: boolean; participacao?: Participacao }[]
) {
  if (registros.length === 0) return;
  const data = registros[0].data;
  const studentIds = registros.map((r) => r.aluno_id);

  const { data: existingRecords, error: fetchError } = await supabase
    .from("frequencia")
    .select("id, aluno_id")
    .eq("data", data)
    .in("aluno_id", studentIds);

  if (fetchError) throw fetchError;

  const existingMap = new Map(existingRecords?.map((r) => [r.aluno_id, r.id]));

  const upsertData = registros.map((r) => {
    const recordId = existingMap.get(r.aluno_id) || uuidv4();
    return { id: recordId, aluno_id: r.aluno_id, data: r.data, presente: r.presente, participacao: r.presente ? (r.participacao ?? null) : null };
  });

  const { error: upsertError } = await supabase.from("frequencia").upsert(upsertData);
  if (upsertError) throw upsertError;
}

export async function buscarHistoricoFrequencia(turmaId?: string, dt?: string) {
  let freqQuery = supabase.from("frequencia").select("*");
  if (dt) freqQuery = freqQuery.eq("data", dt);

  const { data: dataFrequencia, error: errorFrequencia } = await freqQuery;
  if (errorFrequencia) throw errorFrequencia;

  const { data: dataAlunos, error: errorAlunos } = await supabase
    .from("alunos").select("id, nome, turma_id, numero_chamada");
  if (errorAlunos) throw errorAlunos;

  let turmaNormalizada: string | null = null;
  if (turmaId && turmaId !== 'ALL') {
    turmaNormalizada = turmaId.replace(/º/g, "").replace(/\s/g, "").toUpperCase();
  }

  const alunosMap = new Map();
  dataAlunos?.forEach((aluno: any) => { alunosMap.set(aluno.id, aluno); });

  const historico = [];
  for (const registro of dataFrequencia || []) {
    const aluno = alunosMap.get(registro.aluno_id);
    if (aluno) {
      if (turmaNormalizada && aluno.turma_id !== turmaNormalizada) continue;
      historico.push({
        id: registro.id, aluno_id: registro.aluno_id, data: registro.data,
        presente: registro.presente, nome: aluno.nome, turma_id: aluno.turma_id,
        numero_chamada: aluno.numero_chamada,
        participacao: registro.participacao ?? null,
        justificativa_motivo: registro.justificativa_motivo ?? null,
        justificativa_observacao: registro.justificativa_observacao ?? null,
      });
    }
  }

  historico.sort((a, b) => {
    const numA = a.numero_chamada ?? Infinity;
    const numB = b.numero_chamada ?? Infinity;
    if (numA !== numB) return numA - numB;
    return a.nome.localeCompare(b.nome);
  });

  return historico;
}

export interface AlunoEspecial {
  id: string;
  nome: string;
  turma_id: string;
  cid_diagnostico: string | null;
  transferido: boolean;
}

// Lista completa de alunos especiais (AEE), com CID/diagnóstico e situação
// de transferência — base pra busca por CID na hora de preparar a prova
// bimestral.
export async function buscarAlunosEspeciais(): Promise<AlunoEspecial[]> {
  const { data, error } = await supabase
    .from('alunos_especiais')
    .select('id, nome, turma_id, cid_diagnostico, transferido')
    .order('turma_id', { ascending: true });
  if (error) throw error;
  return (data || []) as AlunoEspecial[];
}

// Datas com chamada já registrada para uma turma, mais recentes primeiro —
// usado pela "Gestão de Chamadas" no Histórico pra listar dias já lançados
// e permitir editar direto, sem precisar adivinhar a data.
export async function buscarDatasComChamada(turmaId: string) {
  const turmaNormalizada = turmaId.replace(/º/g, "").replace(/\s/g, "").toUpperCase();
  const { data: alunos, error: errAlunos } = await supabase
    .from("alunos").select("id").eq("turma_id", turmaNormalizada);
  if (errAlunos) throw errAlunos;

  const alunoIds = (alunos || []).map((a: any) => a.id);
  if (alunoIds.length === 0) return [];

  const { data, error } = await supabase
    .from("frequencia").select("data, presente").in("aluno_id", alunoIds);
  if (error) throw error;

  const porData = new Map<string, { presentes: number; faltas: number }>();
  (data || []).forEach((r: any) => {
    const atual = porData.get(r.data) || { presentes: 0, faltas: 0 };
    if (r.presente) atual.presentes++; else atual.faltas++;
    porData.set(r.data, atual);
  });

  return Array.from(porData.entries())
    .map(([data, contagem]) => ({ data, ...contagem }))
    .sort((a, b) => b.data.localeCompare(a.data));
}

export async function buscarAlunos(turmaId: string) {
  const turmaNormalizada = turmaId.replace("o", "").replace(/\s/g, "").toUpperCase();
  const { data, error } = await supabase
    // Colunas explícitas: telas sem login (agenda, inscrição do interclasses) usam
    // esta função, e o token_acesso do Portal não pode ser lido por elas.
    .from("alunos").select("id, nome, turma_id, numero_chamada, sexo").eq("turma_id", turmaNormalizada)
    .order("numero_chamada", { ascending: true, nullsFirst: false });
  if (error) console.error('Erro ao buscar alunos:', error);
  return (data || []) as any[];
}

export async function buscarRelatorioFrequencia(turmaId?: string, dataInicio?: string, dataFim?: string) {
  let freqQuery = supabase.from("frequencia").select("*");
  if (dataInicio) freqQuery = freqQuery.gte("data", dataInicio);
  if (dataFim) freqQuery = freqQuery.lte("data", dataFim);

  const { data: dataFrequencia, error: errorFrequencia } = await freqQuery;
  if (errorFrequencia) throw errorFrequencia;

  const { data: dataAlunos, error: errorAlunos } = await supabase
    .from("alunos").select("id, nome, turma_id, numero_chamada");
  if (errorAlunos) throw errorAlunos;

  let turmaNormalizada: string | null = null;
  if (turmaId && turmaId !== 'ALL') {
    turmaNormalizada = turmaId.replace(/º/g, "").replace(/\s/g, "").toUpperCase();
  }

  const alunosMap = new Map();
  dataAlunos?.forEach((aluno: any) => {
    if (!turmaNormalizada || aluno.turma_id === turmaNormalizada) {
      alunosMap.set(aluno.id, {
        id: aluno.id, nome: aluno.nome, turma_id: aluno.turma_id,
        numero_chamada: aluno.numero_chamada, total: 0, presencas: 0, faltas: 0
      });
    }
  });

  for (const registro of dataFrequencia || []) {
    const aluno = alunosMap.get(registro.aluno_id);
    if (aluno) {
      aluno.total += 2;
      if (registro.presente) aluno.presencas += 2;
      else aluno.faltas += 2;
    }
  }

  const relatorio: any[] = [];
  alunosMap.forEach((aluno) => {
    if (aluno.total > 0) {
      const p = (aluno.presencas / aluno.total) * 100;
      const frequencia = parseFloat(p.toFixed(2));
      const status = frequencia >= 75 ? 'OK' : frequencia >= 50 ? 'Atencao' : 'Critico';
      relatorio.push({ ...aluno, frequencia, status });
    }
  });

  relatorio.sort((a, b) => {
    const numA = a.numero_chamada ?? Infinity;
    const numB = b.numero_chamada ?? Infinity;
    if (numA !== numB) return numA - numB;
    return a.nome.localeCompare(b.nome);
  });

  return relatorio;
}

// Salva notas - inclui situacao, data_situacao e faltas
export async function salvarNotas(
  turma: string,
  bimestre: number,
  alunos: {
    numero: number;
    nome: string;
    nota: number | null;
    nota_texto?: string | null;
    situacao?: string;
    data_situacao?: string;
    faltas?: number;
  }[]
) {
  const existentes = await buscarNotas(turma, bimestre);
  const upsertData = alunos.map(a => ({
    turma,
    bimestre,
    numero: a.numero,
    // Reaproveita o nome já gravado para o "onConflict" (turma,bimestre,nome)
    // cair na mesma linha -- sem isso o mesmo aluno duplica na tabela.
    nome: nomeNasNotas(limparAnotacaoDeSituacao(a.nome), existentes),
    nota: a.nota ?? null,
    nota_texto: a.nota_texto ?? null,
    situacao: a.situacao ?? 'Em Curso',
    data_situacao: a.data_situacao ?? '',
    faltas: a.faltas ?? 0,
  }));

  const { data, error } = await supabase
    .from("notas")
    .upsert(upsertData, { onConflict: "turma,bimestre,nome" })
    .select("nome");
  if (error) throw error;
  if (!data || data.length !== upsertData.length) {
    throw new Error("Nada foi salvo. Faça login novamente e tente de novo.");
  }
}

// Edição manual de uma nota: muda só a coluna `nota` da linha do aluno. Vale o
// que o professor digitar, inclusive baixar (a regra "vale a maior" é só das
// provas). O select confirma a gravação: sem login a RLS não acusa erro.
export async function editarNota(turma: string, bimestre: number, nome: string, nota: number | null) {
  const { data, error } = await supabase
    .from("notas").update({ nota })
    .eq("turma", turma).eq("bimestre", bimestre).eq("nome", nome)
    .select("nome");
  if (error) throw error;
  if (!data || data.length === 0) throw new Error("Nada foi salvo. Faça login novamente e tente de novo.");
}

export async function buscarNotas(turma: string, bimestre: number) {
  const { data, error } = await supabase
    .from("notas").select("*")
    .eq("turma", turma).eq("bimestre", bimestre)
    .order("numero");
  if (error) throw error;
  return data || [];
}

// Lança/atualiza no Diário (tabela `notas`) a nota de UMA prova corrigida no
// Corretor de Provas. Busca a linha existente do aluno antes de sobrescrever
// -- senão o upsert do salvarNotas() reseta situacao/faltas/nota_texto para
// os valores padrão, apagando o que a professora já tinha preenchido ali.
export async function lancarNotaCorretorProva(
  turma: string,
  bimestre: number,
  aluno: { numero: number; nome: string },
  nota: number
): Promise<number> {
  const nomeChave = limparAnotacaoDeSituacao(aluno.nome).toUpperCase();
  const existentes = await buscarNotas(turma, bimestre);
  // Casa por nome (ignorando caixa/acento) e, se ainda assim não achar, pelo nº
  // de chamada -- assim não cria uma linha duplicada do mesmo aluno.
  const nomeGravado = nomeNasNotas(nomeChave, existentes as any[]);
  const atual = (existentes.find((n: any) => n.nome === nomeGravado)
    ?? existentes.find((n: any) => n.numero === aluno.numero)) as any;
  // Regra (10/10/2026): vale sempre a MAIOR nota. Corrigir/recorrigir uma
  // prova nunca rebaixa uma nota que já está no Diário (ex.: 8,5 não vira 7,0).
  const atualNota = atual?.nota == null ? null : Number(atual.nota);
  if (atualNota != null && atualNota >= nota) return atualNota; // nada a gravar
  await salvarNotas(turma, bimestre, [{
    numero: aluno.numero,
    nome: atual?.nome ?? aluno.nome,
    nota,
    nota_texto: atual?.nota_texto ?? null,
    situacao: atual?.situacao ?? 'Em Curso',
    data_situacao: atual?.data_situacao ?? '',
    faltas: atual?.faltas ?? 0,
  }]);
  return nota;
}

// Corrige nomes/sobrenomes dos alunos da turma comparando por posição na lista
// (mesma logica do "Sincronizar Nomes" do Dashboard) -- nao apaga nem recria
// ninguem, entao IDs e historico ficam intactos. Casa por posicao (nao pelo
// valor de numero_chamada) para nao ser afetado por buracos na numeracao
// (ex: quando um duplicado foi excluido e a numeracao ficou com um salto).
// Remove anotacoes de situacao que a extracao por IA (ou uma edicao manual)
// pode ter colado dentro do proprio nome, tipo "Fulano - Transf." ou
// "Fulano Remanejado em 03/08/2026". O nome nunca deve carregar essa
// informacao -- ela pertence ao campo situacao da tabela notas.
function limparAnotacaoDeSituacao(nome: string): string {
  return nome
    .replace(/\s*[-–—]?\s*(foi\s+)?(transferid[oa]s?|transf\.?|remanejad[oa]s?)\.?(\s+em)?\s*(\d{2}\/\d{2}\/\d{4})?\s*$/i, '')
    .trim();
}

export async function sincronizarNomesAlunos(
  turmaId: string,
  extraidos: { numero: number; nome: string }[]
): Promise<{ changed: number; failed: number }> {
  const { data: existentes, error } = await supabase
    .from('alunos')
    .select('id, nome, numero_chamada')
    .eq('turma_id', turmaId);
  if (error) throw error;
  if (!existentes || existentes.length === 0) return { changed: 0, failed: 0 };

  const ordenados = [...existentes].sort((a: any, b: any) =>
    (a.numero_chamada ?? Infinity) - (b.numero_chamada ?? Infinity)
  );
  const extraidosOrdenados = [...extraidos].sort((a, b) => a.numero - b.numero);
  const n = Math.min(ordenados.length, extraidosOrdenados.length);

  let changed = 0;
  let failed = 0;

  for (let i = 0; i < n; i++) {
    const atual: any = ordenados[i];
    const nomeExtraido = extraidosOrdenados[i].nome?.trim();
    const nomeNovo = nomeExtraido ? limparAnotacaoDeSituacao(nomeExtraido) : '';
    if (!nomeNovo || nomeNovo === String(atual.nome).trim()) continue;

    const { data, error: updError } = await supabase
      .from('alunos')
      .update({ nome: nomeNovo })
      .eq('id', atual.id)
      .select('id');
    if (updError || !data || data.length === 0) { failed++; continue; }
    changed++;
  }

  return { changed, failed };
}

// Alinha o nome gravado na tabela `notas` (uma linha por bimestre) com o do
// cadastro `alunos`. So troca quando a correspondencia e inequivoca: o nome das
// notas nao existe no cadastro, e so UM aluno do cadastro, ainda sem linha
// naquele bimestre, tem nome quase igual (grafia parecida ou sobrenome a mais).
// Transferidos que ja nao estao no cadastro ficam como estao.
const normNome = (s: string) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

function distanciaEdicao(a: string, b: string): number {
  const d: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let anterior = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, anterior + (a[i - 1] === b[j - 1] ? 0 : 1));
      anterior = temp;
    }
  }
  return d[b.length];
}

function nomesQuaseIguais(a: string, b: string): boolean {
  const ta = a.split(' '), tb = b.split(' ');
  const [curto, longo] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  if (curto.length >= 3 && longo.length - curto.length <= 2) {
    let k = 0; // palavras do nome curto aparecem, em ordem, no longo ("de"/"da Silva" a mais)
    for (const t of longo) if (k < curto.length && t === curto[k]) k++;
    if (k === curto.length) return true;
  }
  const maior = Math.max(a.length, b.length);
  return 1 - distanciaEdicao(a, b) / maior >= 0.9;
}

export type MudancaNomeNota = { id: string; turma: string; bimestre: number; de: string; para: string };

export async function planejarSincroniaNomesNotas(turmas: string[]): Promise<MudancaNomeNota[]> {
  const mudancas: MudancaNomeNota[] = [];
  for (const turma of turmas) {
    const [{ data: als, error: e1 }, { data: nts, error: e2 }] = await Promise.all([
      supabase.from('alunos').select('nome').eq('turma_id', turma),
      supabase.from('notas').select('id, bimestre, nome').eq('turma', turma).limit(2000),
    ]);
    if (e1) throw e1;
    if (e2) throw e2;
    const cadastro = (als ?? []).map((a: any) => String(a.nome));
    const norms = new Set(cadastro.map(normNome));
    for (let bim = 1; bim <= 4; bim++) {
      const doBim = (nts ?? []).filter((n: any) => n.bimestre === bim);
      const jaTem = new Set(doBim.map((n: any) => normNome(n.nome)));
      const livres = cadastro.filter(n => !jaTem.has(normNome(n)));
      for (const linha of doBim as any[]) {
        const nn = normNome(linha.nome);
        if (norms.has(nn)) continue; // mesmo aluno (so maiuscula/acento muda): nao mexe
        const candidatos = livres.filter(c => nomesQuaseIguais(nn, normNome(c)));
        if (candidatos.length === 1) {
          livres.splice(livres.indexOf(candidatos[0]), 1);
          mudancas.push({ id: linha.id, turma, bimestre: bim, de: linha.nome, para: candidatos[0] });
        }
      }
    }
  }
  return mudancas;
}

export async function aplicarSincroniaNomesNotas(mudancas: MudancaNomeNota[]): Promise<{ ok: number; falhas: number }> {
  let ok = 0, falhas = 0;
  for (const m of mudancas) {
    const { data, error } = await supabase.from('notas').update({ nome: m.para }).eq('id', m.id).select('id');
    if (error || !data || data.length === 0) falhas++; else ok++;
  }
  return { ok, falhas };
}

// ------------------------------------------------------------
// Trabalhos (registro de entregas dos alunos)
// ------------------------------------------------------------

export interface Trabalho {
  id: string;
  titulo: string;
  descricao: string | null;
  data: string | null;
  bimestre: number;
  valor: number | null;
  turma: string;
  observacoes: string | null;
  criado_em: string;
  atualizado_em: string;
}

export interface TrabalhoRegistro {
  id: string;
  trabalho_id: string;
  aluno_id: string;
  situacao: 'fez' | 'nao_fez';
  nota: number | null;
  observacao: string | null;
  criado_em: string;
  atualizado_em: string;
}

export async function buscarTrabalhos(turma: string, bimestre: number): Promise<Trabalho[]> {
  const { data, error } = await supabase
    .from("trabalhos").select("*")
    .eq("turma", turma).eq("bimestre", bimestre)
    .order("data", { ascending: false, nullsFirst: false })
    .order("criado_em", { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function criarTrabalho(payload: {
  titulo: string;
  descricao?: string | null;
  data?: string | null;
  bimestre: number;
  valor?: number | null;
  turma: string;
  observacoes?: string | null;
}): Promise<Trabalho> {
  const { data, error } = await supabase
    .from("trabalhos")
    .insert({
      titulo: payload.titulo,
      descricao: payload.descricao ?? null,
      data: payload.data ?? null,
      bimestre: payload.bimestre,
      valor: payload.valor ?? null,
      turma: payload.turma,
      observacoes: payload.observacoes ?? null,
    })
    .select("*")
    .single();
  if (error) throw error;
  return data;
}

export async function excluirTrabalho(trabalhoId: string) {
  // trabalhos_registros é apagado junto via ON DELETE CASCADE (ver sql/trabalhos_setup.sql)
  const { error } = await supabase.from("trabalhos").delete().eq("id", trabalhoId);
  if (error) throw error;
}

export async function buscarRegistrosTrabalho(trabalhoId: string): Promise<TrabalhoRegistro[]> {
  const { data, error } = await supabase
    .from("trabalhos_registros").select("*")
    .eq("trabalho_id", trabalhoId);
  if (error) throw error;
  return data || [];
}

export async function salvarRegistrosTrabalho(
  trabalhoId: string,
  registros: { aluno_id: string; situacao: 'fez' | 'nao_fez'; nota: number | null; observacao: string | null }[]
) {
  if (registros.length === 0) return;
  const upsertData = registros.map(r => ({
    trabalho_id: trabalhoId,
    aluno_id: r.aluno_id,
    situacao: r.situacao,
    nota: r.nota ?? null,
    observacao: r.observacao ?? null,
  }));
  const { error } = await supabase
    .from("trabalhos_registros")
    .upsert(upsertData, { onConflict: "trabalho_id,aluno_id" });
  if (error) throw error;
}

export async function removerRegistrosTrabalho(trabalhoId: string, alunoIds: string[]) {
  if (alunoIds.length === 0) return;
  const { error } = await supabase
    .from("trabalhos_registros")
    .delete()
    .eq("trabalho_id", trabalhoId)
    .in("aluno_id", alunoIds);
  if (error) throw error;
}

export async function buscarTrabalhosHistorico(filtros: {
  turma?: string;
  bimestre?: number;
  dataInicio?: string;
  dataFim?: string;
  nome?: string;
}): Promise<Trabalho[]> {
  let query = supabase.from("trabalhos").select("*");
  if (filtros.turma) query = query.eq("turma", filtros.turma);
  if (filtros.bimestre) query = query.eq("bimestre", filtros.bimestre);
  if (filtros.dataInicio) query = query.gte("data", filtros.dataInicio);
  if (filtros.dataFim) query = query.lte("data", filtros.dataFim);
  if (filtros.nome) query = query.ilike("titulo", `%${filtros.nome}%`);
  query = query.order("data", { ascending: false, nullsFirst: false }).order("criado_em", { ascending: false });
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

// ------------------------------------------------------------
// Interclasses IOP — inscrição individual de alunos por equipe
// ------------------------------------------------------------

// Turmas "reais" do sistema, derivadas dos alunos já cadastrados — evita
// manter uma lista de turmas hardcoded e desatualizada em mais um lugar.
export async function buscarTurmasDisponiveis(): Promise<string[]> {
  const { data, error } = await supabase.from('alunos').select('turma_id');
  if (error) throw error;
  const turmas = new Set<string>();
  (data || []).forEach((r: any) => { if (r.turma_id) turmas.add(r.turma_id); });
  return Array.from(turmas).sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
}

export async function buscarInscricoesInterclasses(edicao: string): Promise<InscricaoInterclasses[]> {
  const { data, error } = await supabase
    .from('interclasses_inscricoes')
    .select('*')
    .eq('edicao', edicao)
    .order('nome_time', { ascending: true })
    .order('numero_camisa', { ascending: true, nullsFirst: false });
  if (error) throw error;
  return (data || []) as InscricaoInterclasses[];
}

export interface InscricaoInterclassesPayload {
  edicao: string;
  aluno_id: string | null;
  nome_completo: string;
  turma_id: string;
  numero_chamada: number;
  numero_camisa: number;
  nome_time: string;
  modalidade: string;
  categoria: string;
  genero?: string | null;
}

export async function criarInscricaoInterclasses(payload: InscricaoInterclassesPayload): Promise<InscricaoInterclasses> {
  const { data, error } = await supabase
    .from('interclasses_inscricoes')
    .insert(payload)
    .select()
    .single();
  if (error) throw error;
  return data as InscricaoInterclasses;
}

export async function atualizarInscricaoInterclasses(
  id: string,
  payload: Partial<InscricaoInterclassesPayload>
): Promise<InscricaoInterclasses> {
  const { data, error } = await supabase
    .from('interclasses_inscricoes')
    .update(payload)
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data as InscricaoInterclasses;
}

export async function excluirInscricaoInterclasses(id: string) {
  const { error } = await supabase.from('interclasses_inscricoes').delete().eq('id', id);
  if (error) throw error;
}

// Edição pública por código do time (sql/interclasses_edicao_por_codigo.sql).
// UPDATE/DELETE seguem fechados pra "anon" — tudo passa por RPC que valida
// o código e o prazo de inscrição.
export async function gerarCodigoTime(edicao: string, modalidade: string, nomeTime: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('interclasses_gerar_codigo',
    { p_edicao: edicao, p_modalidade: modalidade, p_nome_time: nomeTime });
  if (error) throw error;
  return (data as string | null) ?? null;
}

export async function validarCodigoTime(edicao: string, modalidade: string, nomeTime: string, codigo: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('interclasses_validar_codigo',
    { p_edicao: edicao, p_modalidade: modalidade, p_nome_time: nomeTime, p_codigo: codigo });
  if (error) throw error;
  return !!data;
}

export async function removerAlunoComCodigo(codigo: string, id: string) {
  const { error } = await supabase.rpc('interclasses_remover_aluno', { p_codigo: codigo, p_id: id });
  if (error) throw error;
}

export async function atualizarCamisaComCodigo(codigo: string, id: string, camisa: number) {
  const { error } = await supabase.rpc('interclasses_atualizar_camisa', { p_codigo: codigo, p_id: id, p_camisa: camisa });
  if (error) throw error;
}

// Códigos de edição de todos os times (só professor logado — sem policy pra anon).
export async function buscarCodigosTimes(edicao: string): Promise<{ modalidade: string; time_norm: string; codigo: string }[]> {
  const { data, error } = await supabase
    .from('interclasses_times_codigos')
    .select('modalidade, time_norm, codigo')
    .eq('edicao', edicao);
  if (error) throw error;
  return data || [];
}

// Renomeia o time de várias inscrições de uma vez — usado pra corrigir/mesclar
// times que ficaram separados por erro de digitação (ex: "O Pernas de Pau" vs
// "Os Pernas de Pau").
export async function renomearTimeInterclasses(ids: string[], nomeNovo: string) {
  if (ids.length === 0) return;
  const { error } = await supabase
    .from('interclasses_inscricoes')
    .update({ nome_time: nomeNovo.trim() })
    .in('id', ids);
  if (error) throw error;
}

// Move um time inteiro para outra modalidade (ex.: inscrito em Queimada por
// engano). Recusa se algum aluno já estiver na modalidade de destino ou se já
// existir um time com o mesmo nome lá — nada é movido pela metade. O código de
// edição do time vai junto (quando existe).
export async function moverTimeDeModalidade(
  edicao: string,
  inscricoes: { id: string; aluno_id: string | null; turma_id: string; nome_completo: string }[],
  nomeTime: string,
  origem: string,
  destino: string,
) {
  const { data: destinoRows, error: erroBusca } = await supabase
    .from('interclasses_inscricoes')
    .select('aluno_id, turma_id, nome_completo, nome_time')
    .eq('edicao', edicao)
    .eq('modalidade', destino);
  if (erroBusca) throw erroBusca;
  const rows = destinoRows || [];
  const norm = (t: string) => t.trim().toLowerCase();
  if (rows.some(r => norm(r.nome_time) === norm(nomeTime))) {
    throw new Error(`Já existe um time chamado "${nomeTime}" na modalidade de destino. Renomeie um deles antes de mover.`);
  }
  const idsDestino = new Set(rows.map(r => r.aluno_id).filter(Boolean));
  const chavesDestino = new Set(rows.map(r => `${r.turma_id}|${norm(r.nome_completo)}`));
  const conflitos = inscricoes.filter(i =>
    (i.aluno_id && idsDestino.has(i.aluno_id)) || chavesDestino.has(`${i.turma_id}|${norm(i.nome_completo)}`));
  if (conflitos.length > 0) {
    throw new Error(`Já inscritos na modalidade de destino: ${conflitos.map(c => c.nome_completo).join(', ')}. Resolva isso antes de mover.`);
  }
  const { error } = await supabase
    .from('interclasses_inscricoes')
    .update({ modalidade: destino })
    .in('id', inscricoes.map(i => i.id));
  if (error) throw error;
  await supabase
    .from('interclasses_times_codigos')
    .update({ modalidade: destino })
    .eq('edicao', edicao).eq('modalidade', origem).eq('time_norm', norm(nomeTime));
}

// Copia um time para outra modalidade, sem tirar ninguém da original. Se já
// existir um time com o mesmo nome no destino, só acrescenta quem falta (merge).
// Quem já está inscrito no destino (em qualquer time) é ignorado e devolvido em
// "ignorados"; o que passar do máximo de jogadores também.
export async function copiarTimeParaModalidade(
  edicao: string,
  inscricoes: InscricaoInterclasses[],
  nomeTime: string,
  destino: string,
  maximoJogadores: number,
): Promise<{ copiados: number; ignorados: string[] }> {
  const { data: destinoRows, error: erroBusca } = await supabase
    .from('interclasses_inscricoes')
    .select('aluno_id, turma_id, nome_completo, nome_time, numero_camisa')
    .eq('edicao', edicao)
    .eq('modalidade', destino);
  if (erroBusca) throw erroBusca;
  const rows = destinoRows || [];
  const norm = (t: string) => t.trim().toLowerCase();
  const idsDestino = new Set(rows.map(r => r.aluno_id).filter(Boolean));
  const chavesDestino = new Set(rows.map(r => `${r.turma_id}|${norm(r.nome_completo)}`));
  const doTime = rows.filter(r => norm(r.nome_time) === norm(nomeTime));
  const camisasUsadas = new Set<number>(doTime.map(r => r.numero_camisa));
  const timeJaExistia = doTime.length > 0;
  let vagas = Math.max(0, maximoJogadores - doTime.length);

  const ignorados: string[] = [];
  const novos: Record<string, unknown>[] = [];
  for (const i of inscricoes) {
    const jaNoDestino = (i.aluno_id && idsDestino.has(i.aluno_id)) || chavesDestino.has(`${i.turma_id}|${norm(i.nome_completo)}`);
    if (jaNoDestino) { ignorados.push(`${i.nome_completo} (já inscrito no destino)`); continue; }
    if (vagas <= 0) { ignorados.push(`${i.nome_completo} (time cheio)`); continue; }
    let camisa = i.numero_camisa;
    while (camisasUsadas.has(camisa)) camisa++;
    camisasUsadas.add(camisa);
    vagas--;
    novos.push({
      edicao, aluno_id: i.aluno_id, nome_completo: i.nome_completo, turma_id: i.turma_id,
      numero_chamada: i.numero_chamada, numero_camisa: camisa, nome_time: nomeTime,
      modalidade: destino, categoria: i.categoria, genero: i.genero,
    });
  }
  if (novos.length > 0) {
    const { error } = await supabase.from('interclasses_inscricoes').insert(novos);
    if (error) throw error;
    if (!timeJaExistia) {
      const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const codigo = Array.from({ length: 6 }, () => alfabeto[Math.floor(Math.random() * alfabeto.length)]).join('');
      await supabase.from('interclasses_times_codigos')
        .upsert({ edicao, modalidade: destino, time_norm: norm(nomeTime), codigo }, { onConflict: 'edicao,modalidade,time_norm', ignoreDuplicates: true });
    }
  }
  return { copiados: novos.length, ignorados };
}

// Apaga TODAS as inscrições de uma edição de uma vez — usado pra zerar dados
// de teste antes de abrir pra valer.
export async function limparInscricoesInterclasses(edicao: string) {
  const { error } = await supabase.from('interclasses_inscricoes').delete().eq('edicao', edicao);
  if (error) throw error;
}

// Prazo de inscrição (início/fim/desativação manual) por edição — editável
// pelo professor na aba "Inscrição de Alunos", em vez de fixo no código.
export interface ConfigInterclasses {
  edicao: string;
  inscricoes_inicio: string;
  inscricoes_fim: string;
  inscricoes_desativadas: boolean;
  congresso_tecnico: string | null;
  // Só existe depois de rodar sql/interclasses_cronograma_minutos.sql.
  minutos_por_jogo?: number | null;
  atualizado_em: string;
}

export async function buscarConfigInterclasses(edicao: string): Promise<ConfigInterclasses | null> {
  const { data, error } = await supabase
    .from('interclasses_configuracoes')
    .select('*')
    .eq('edicao', edicao)
    .maybeSingle();
  if (error) throw error;
  return data as ConfigInterclasses | null;
}

export async function salvarConfigInterclasses(
  edicao: string,
  patch: Partial<Pick<ConfigInterclasses, 'inscricoes_inicio' | 'inscricoes_fim' | 'inscricoes_desativadas' | 'congresso_tecnico'>>
): Promise<ConfigInterclasses> {
  const { data, error } = await supabase
    .from('interclasses_configuracoes')
    .upsert({ edicao, ...patch, atualizado_em: new Date().toISOString() }, { onConflict: 'edicao' })
    .select()
    .single();
  if (error) throw error;
  return data as ConfigInterclasses;
}

// Minutos por jogo do Cronograma, compartilhado com a página pública. Se a
// coluna ainda não existe (SQL não rodado), devolve null / lança no salvar e
// a tela cai pro valor guardado no navegador.
export async function buscarMinutosPorJogo(edicao: string): Promise<number | null> {
  try {
    const cfg = await buscarConfigInterclasses(edicao);
    return cfg?.minutos_por_jogo ?? null;
  } catch { return null; }
}

export async function salvarMinutosPorJogo(edicao: string, minutos: number): Promise<void> {
  const { error } = await supabase
    .from('interclasses_configuracoes')
    .update({ minutos_por_jogo: minutos, atualizado_em: new Date().toISOString() })
    .eq('edicao', edicao);
  if (error) throw error;
}

// Elegibilidade pela regra de notas vermelhas (máx. 1 nota < 7,0 após a
// Recuperação 1º Semestre substituir a nota do 2º bimestre na disciplina
// reprovada — ver sql/interclasses_elegibilidade.sql). É um instantâneo
// importado manualmente dos PDFs do SIMAED, não uma consulta ao vivo em
// notas por disciplina (o app ainda não lança nota por disciplina).
export interface ElegibilidadeInterclasses {
  id: string;
  edicao: string;
  aluno_id: string | null;
  nome: string;
  turma_id: string;
  numero_chamada: number | null;
  status: 'apto' | 'atencao' | 'inapto' | 'transferido' | 'remanejado';
  notas_vermelhas_bimestre: number;
  notas_vermelhas_final: number;
  situacao: string | null;
  data_situacao: string | null;
  atualizado_em: string;
}

export async function buscarElegibilidadeInterclasses(edicao: string, turmaIds?: string[]): Promise<ElegibilidadeInterclasses[]> {
  let query = supabase.from('interclasses_elegibilidade').select('*').eq('edicao', edicao);
  if (turmaIds && turmaIds.length > 0) query = query.in('turma_id', turmaIds);
  const { data, error } = await query.order('turma_id', { ascending: true }).order('numero_chamada', { ascending: true, nullsFirst: false });
  if (error) {
    console.error('Erro ao buscar elegibilidade Interclasses (tabela pode não existir ainda):', error);
    return [];
  }
  return (data || []) as ElegibilidadeInterclasses[];
}

// Ajuste manual feito pelo professor quando a Secretaria regulariza notas
// depois do instantâneo importado: recalcula o status pela mesma regra do SQL
// (0 vermelhas = apto, 1 = atenção, 2+ = inapto). Reimportar o SQL de
// elegibilidade sobrescreve esse ajuste (ON CONFLICT).
export async function atualizarNotasVermelhasElegibilidade(id: string, notasVermelhasFinal: number): Promise<ElegibilidadeInterclasses> {
  const status = notasVermelhasFinal >= 2 ? 'inapto' : notasVermelhasFinal === 1 ? 'atencao' : 'apto';
  const { data, error } = await supabase
    .from('interclasses_elegibilidade')
    .update({ status, notas_vermelhas_final: notasVermelhasFinal, atualizado_em: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data as ElegibilidadeInterclasses;
}

// Interclasses IOP — campeonatos/jogos (motor de competição, isolado por
// modalidade + categoria)
// ------------------------------------------------------------

export interface CampeonatoInterclasses {
  id: string;
  edicao: string;
  modalidade: string;
  categoria: string;
  formato: string;
  fase: string;
  swiss_round: number;
  playoffs_n: number | null;
  config: Record<string, unknown>;
  campeao: string | null;
  vice: string | null;
  terceiro: string | null;
  criado_em: string;
  atualizado_em: string;
}

export interface JogoInterclasses {
  id: string;
  campeonato_id: string;
  equipe_a: string | null;
  equipe_b: string | null;
  grupo_nome: string | null;
  fase: string;
  rodada: number;
  bracket_idx: number | null;
  is_bye: boolean;
  jogado: boolean;
  vencedor: string | null;
  resultado: Record<string, unknown> | null;
  // Só usados no Mata-Mata Duplo — roteamento pra chave de vencedores (W),
  // de perdedores (L) e Grande Final (GF). Ver genDoubleElim/aplicarResultadoDuplo
  // em src/domain/interclassesCampeonato.ts.
  chave: 'W' | 'L' | 'GF' | null;
  destino_vencedor: { jogoId: string; slot: 'A' | 'B' } | null;
  destino_perdedor: { jogoId: string; slot: 'A' | 'B' } | null;
  lado_ausente_fixo: 'A' | 'B' | null;
  // Remarcação manual no Cronograma ("21/10 13:30"); null = horário da fila.
  reprogramado?: string | null;
  criado_em: string;
  atualizado_em: string;
}

export async function buscarCampeonato(
  edicao: string, modalidade: string, categoria: string
): Promise<CampeonatoInterclasses | null> {
  const { data, error } = await supabase
    .from('interclasses_campeonatos')
    .select('*')
    .eq('edicao', edicao).eq('modalidade', modalidade).eq('categoria', categoria)
    .maybeSingle();
  if (error) throw error;
  return data as CampeonatoInterclasses | null;
}

export async function criarCampeonato(payload: {
  edicao: string; modalidade: string; categoria: string; formato: string; playoffs_n?: number | null;
}): Promise<CampeonatoInterclasses> {
  const { data, error } = await supabase
    .from('interclasses_campeonatos')
    .insert(payload)
    .select()
    .single();
  if (error) throw error;
  return data as CampeonatoInterclasses;
}

export async function atualizarCampeonato(
  id: string, patch: Partial<Pick<CampeonatoInterclasses, 'fase' | 'swiss_round' | 'campeao' | 'vice' | 'terceiro' | 'config'>>
): Promise<void> {
  const { error } = await supabase
    .from('interclasses_campeonatos')
    .update({ ...patch, atualizado_em: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
}

export async function excluirCampeonato(id: string) {
  const { error } = await supabase.from('interclasses_campeonatos').delete().eq('id', id);
  if (error) throw error;
}

export async function buscarJogos(campeonatoId: string): Promise<JogoInterclasses[]> {
  const { data, error } = await supabase
    .from('interclasses_jogos')
    .select('*')
    .eq('campeonato_id', campeonatoId)
    .order('rodada', { ascending: true });
  if (error) throw error;
  return (data || []) as JogoInterclasses[];
}

// Todos os campeonatos de uma modalidade (qualquer ano/gênero/final) com seus
// jogos — base do Cronograma, que ordena os jogos de todos os campeonatos
// numa fila única pra uma quadra só.
export async function buscarCampeonatosComJogos(
  edicao: string, modalidade: string
): Promise<{ campeonato: CampeonatoInterclasses; jogos: JogoInterclasses[] }[]> {
  const { data: camps, error } = await supabase
    .from('interclasses_campeonatos')
    .select('*')
    .eq('edicao', edicao).eq('modalidade', modalidade);
  if (error) throw error;
  const lista = (camps || []) as CampeonatoInterclasses[];
  if (lista.length === 0) return [];
  const { data: jogos, error: erroJogos } = await supabase
    .from('interclasses_jogos')
    .select('*')
    .in('campeonato_id', lista.map(c => c.id))
    .order('rodada', { ascending: true });
  if (erroJogos) throw erroJogos;
  const todos = (jogos || []) as JogoInterclasses[];
  return lista.map(c => ({ campeonato: c, jogos: todos.filter(j => j.campeonato_id === c.id) }));
}

export async function criarJogos(
  campeonatoId: string,
  jogos: Omit<JogoInterclasses, 'id' | 'campeonato_id' | 'criado_em' | 'atualizado_em'>[]
): Promise<JogoInterclasses[]> {
  if (jogos.length === 0) return [];
  const rows = jogos.map(j => ({ ...j, campeonato_id: campeonatoId }));
  const { data, error } = await supabase.from('interclasses_jogos').insert(rows).select();
  if (error) throw error;
  return (data || []) as JogoInterclasses[];
}

export async function salvarResultadoJogo(
  jogoId: string,
  patch: { jogado: boolean; vencedor: string | null; resultado: Record<string, unknown> }
): Promise<void> {
  const { error } = await supabase
    .from('interclasses_jogos')
    .update({ ...patch, atualizado_em: new Date().toISOString() })
    .eq('id', jogoId);
  if (error) throw error;
}

export async function atualizarJogo(jogoId: string, patch: Partial<JogoInterclasses>): Promise<void> {
  const { error } = await supabase
    .from('interclasses_jogos')
    .update({ ...patch, atualizado_em: new Date().toISOString() })
    .eq('id', jogoId);
  if (error) throw error;
}

// ------------------------------------------------------------
// Rodízio de Futsal ("Rei da Quadra")
// ------------------------------------------------------------

export interface RodizioSessao {
  id: string;
  turma_id: string;
  modalidade: string;
  modo: 'rei_da_quadra' | 'fila_continua' | 'ordem_fixa' | 'rodizio_equilibrado';
  limite_permanencia: number | null;
  data: string;
  status: 'em_andamento' | 'finalizada';
  criado_em: string;
  atualizado_em: string;
}

export interface RodizioTime {
  id: string;
  sessao_id: string;
  nome: string;
  capitao_aluno_id: string | null;
  capitao_nome: string;
  ordem_inicial: number;
  criado_durante_rodizio: boolean;
  time_cerca: boolean;
  criado_em: string;
}

export interface RodizioJogador {
  id: string;
  time_id: string;
  aluno_id: string;
  aluno_nome: string;
}

export interface RodizioJogo {
  id: string;
  sessao_id: string;
  numero: number;
  equipe_a_id: string;
  equipe_b_id: string;
  vencedor_id: string;
  fila_apos: string[];
  criado_em: string;
}

export interface RodizioSessaoCompleta {
  sessao: RodizioSessao;
  times: RodizioTime[];
  jogadores: RodizioJogador[];
  jogos: RodizioJogo[];
}

export async function criarSessaoRodizio(payload: {
  turmaId: string;
  modalidade: string;
  limitePermanencia: number | null;
  times: { nome: string; capitaoAlunoId: string | null; capitaoNome: string; ordemInicial: number; ehTimeCerca?: boolean; jogadores: { alunoId: string; alunoNome: string }[] }[];
}): Promise<RodizioSessaoCompleta> {
  const { data: sessao, error: errSessao } = await supabase
    .from('rodizio_sessoes')
    .insert({ turma_id: payload.turmaId, modalidade: payload.modalidade, limite_permanencia: payload.limitePermanencia })
    .select('*')
    .single();
  if (errSessao) throw errSessao;

  const { data: times, error: errTimes } = await supabase
    .from('rodizio_times')
    .insert(payload.times.map(t => ({
      sessao_id: sessao.id,
      nome: t.nome,
      capitao_aluno_id: t.capitaoAlunoId,
      capitao_nome: t.capitaoNome,
      ordem_inicial: t.ordemInicial,
      criado_durante_rodizio: false,
      time_cerca: t.ehTimeCerca ?? false,
    })))
    .select('*')
    .order('ordem_inicial');
  if (errTimes) throw errTimes;

  const jogadoresRows = payload.times.flatMap((t, i) =>
    t.jogadores.map(j => ({ time_id: times![i].id, aluno_id: j.alunoId, aluno_nome: j.alunoNome }))
  );
  let jogadores: RodizioJogador[] = [];
  if (jogadoresRows.length > 0) {
    const { data, error } = await supabase.from('rodizio_times_jogadores').insert(jogadoresRows).select('*');
    if (error) throw error;
    jogadores = data || [];
  }

  return { sessao, times: times || [], jogadores, jogos: [] };
}

export async function buscarSessaoAbertaRodizio(turmaId: string): Promise<RodizioSessaoCompleta | null> {
  const { data: sessao, error: errSessao } = await supabase
    .from('rodizio_sessoes')
    .select('*')
    .eq('turma_id', turmaId)
    .eq('status', 'em_andamento')
    .order('criado_em', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (errSessao) throw errSessao;
  if (!sessao) return null;
  return buscarSessaoCompleta(sessao.id);
}

export async function buscarSessaoCompleta(sessaoId: string): Promise<RodizioSessaoCompleta> {
  const { data: sessao, error: errSessao } = await supabase
    .from('rodizio_sessoes').select('*').eq('id', sessaoId).single();
  if (errSessao) throw errSessao;

  const { data: times, error: errTimes } = await supabase
    .from('rodizio_times').select('*').eq('sessao_id', sessaoId).order('ordem_inicial');
  if (errTimes) throw errTimes;

  const timeIds = (times || []).map(t => t.id);
  let jogadores: RodizioJogador[] = [];
  if (timeIds.length > 0) {
    const { data, error } = await supabase
      .from('rodizio_times_jogadores').select('*').in('time_id', timeIds);
    if (error) throw error;
    jogadores = data || [];
  }

  const { data: jogos, error: errJogos } = await supabase
    .from('rodizio_jogos').select('*').eq('sessao_id', sessaoId).order('numero');
  if (errJogos) throw errJogos;

  return { sessao, times: times || [], jogadores, jogos: jogos || [] };
}

// Time montado no meio da aula (ex: sobrou aluno sem equipe) — não mexe nos
// times originais, só entra como mais um time da sessão, marcado como
// "criado_durante_rodizio" pra a tela deixar isso visível.
export async function adicionarTimeRodizio(payload: {
  sessaoId: string;
  nome: string;
  capitaoAlunoId: string | null;
  capitaoNome: string;
  ordemInicial: number;
  jogadores: { alunoId: string; alunoNome: string }[];
}): Promise<{ time: RodizioTime; jogadores: RodizioJogador[] }> {
  const { data: time, error: errTime } = await supabase
    .from('rodizio_times')
    .insert({
      sessao_id: payload.sessaoId,
      nome: payload.nome,
      capitao_aluno_id: payload.capitaoAlunoId,
      capitao_nome: payload.capitaoNome,
      ordem_inicial: payload.ordemInicial,
      criado_durante_rodizio: true,
    })
    .select('*')
    .single();
  if (errTime) throw errTime;

  let jogadores: RodizioJogador[] = [];
  if (payload.jogadores.length > 0) {
    const { data, error } = await supabase
      .from('rodizio_times_jogadores')
      .insert(payload.jogadores.map(j => ({ time_id: time.id, aluno_id: j.alunoId, aluno_nome: j.alunoNome })))
      .select('*');
    if (error) throw error;
    jogadores = data || [];
  }

  return { time, jogadores };
}

export async function adicionarJogadorTime(timeId: string, alunoId: string, alunoNome: string): Promise<RodizioJogador> {
  const { data, error } = await supabase
    .from('rodizio_times_jogadores')
    .insert({ time_id: timeId, aluno_id: alunoId, aluno_nome: alunoNome })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function removerJogadorTime(jogadorRegistroId: string) {
  const { error } = await supabase.from('rodizio_times_jogadores').delete().eq('id', jogadorRegistroId);
  if (error) throw error;
}

export async function registrarJogoRodizio(payload: {
  sessaoId: string;
  numero: number;
  equipeAId: string;
  equipeBId: string;
  vencedorId: string;
  filaApos: string[];
}): Promise<RodizioJogo> {
  const { data, error } = await supabase
    .from('rodizio_jogos')
    .insert({
      sessao_id: payload.sessaoId,
      numero: payload.numero,
      equipe_a_id: payload.equipeAId,
      equipe_b_id: payload.equipeBId,
      vencedor_id: payload.vencedorId,
      fila_apos: payload.filaApos,
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function finalizarSessaoRodizio(sessaoId: string) {
  const { error } = await supabase.from('rodizio_sessoes').update({ status: 'finalizada' }).eq('id', sessaoId);
  if (error) throw error;
}

export async function buscarHistoricoSessoesRodizio(filtros: {
  turmaId?: string;
  dataInicio?: string;
  dataFim?: string;
}): Promise<RodizioSessao[]> {
  let query = supabase.from('rodizio_sessoes').select('*').eq('status', 'finalizada');
  if (filtros.turmaId) query = query.eq('turma_id', filtros.turmaId);
  if (filtros.dataInicio) query = query.gte('data', filtros.dataInicio);
  if (filtros.dataFim) query = query.lte('data', filtros.dataFim);
  query = query.order('data', { ascending: false }).order('criado_em', { ascending: false });
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

// Apaga uma sessão do histórico (times, jogadores, jogos e súmulas somem
// junto, por "on delete cascade" — ver sql/rodizio_futsal_setup.sql).
export async function apagarSessaoRodizio(sessaoId: string): Promise<void> {
  const { error } = await supabase.from('rodizio_sessoes').delete().eq('id', sessaoId);
  if (error) throw error;
}

// Apaga todo o histórico (só sessões já finalizadas — nunca mexe numa
// sessão em andamento), opcionalmente só de uma turma.
export async function apagarHistoricoRodizio(filtros: { turmaId?: string } = {}): Promise<void> {
  let query = supabase.from('rodizio_sessoes').delete().eq('status', 'finalizada');
  if (filtros.turmaId) query = query.eq('turma_id', filtros.turmaId);
  const { error } = await query;
  if (error) throw error;
}
