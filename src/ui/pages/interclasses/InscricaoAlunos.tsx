import { useState, useEffect, useMemo, useRef, type FormEvent } from 'react';
import { CheckCircle2, Loader2, Plus, Pencil, Trash2, X, Link2, Check, Calendar, ChevronDown, ChevronUp, Settings } from 'lucide-react';
import { cn } from '../../AppLayout';
import {
  buscarAlunos, criarInscricaoInterclasses, atualizarInscricaoInterclasses, excluirInscricaoInterclasses, limparInscricoesInterclasses,
  buscarConfigInterclasses, salvarConfigInterclasses, type ConfigInterclasses,
  buscarElegibilidadeInterclasses, type ElegibilidadeInterclasses,
  gerarCodigoTime, validarCodigoTime, removerAlunoComCodigo, atualizarCamisaComCodigo, buscarCodigosTimes,
} from '../../../data/supabase';
import {
  agruparPorTime, categoriaFromTurma, maximoJogadoresPara, minimoJogadoresPara, modalidadeConfig,
  chaveElegibilidade, ELEGIBILIDADE_LABEL,
} from '../../../domain/interclasses';
import { corDaEquipe } from './Confrontos';
import { buscarChavesTransferidos, chaveTurmaNomeSemAcento } from '../../../domain/situacaoAluno';
import type { InscricaoInterclasses, Modalidade } from '../../../domain/interclasses';

interface AlunoOficial {
  id: string;
  nome: string;
  turma_id: string;
  numero_chamada: number | null;
  sexo: 'M' | 'F' | null;
}

const LABEL_GENERO: Record<'M' | 'F', string> = { M: '👦 Meninos', F: '👧 Meninas' };

interface Props {
  edicao: string;
  modalidade: Modalidade;
  inscricoes: InscricaoInterclasses[];
  turmas: string[];
  loading: boolean;
  onRefetch: () => Promise<void>;
  // Tela pública (sem login) usada pelos próprios alunos: some com Editar,
  // Excluir e "Limpar tudo" — só o professor logado pode alterar/apagar.
  modoPublico?: boolean;
}

const FORM_VAZIO = { nomeCompleto: '', turmaId: '', numeroChamada: '', numeroCamisa: '', nomeTime: '' };

// Datas do regulamento (Mini Projeto-Regulamento — Jogos Interclasses 2026):
// inscrições abertas de 11/09 até o Congresso Técnico, dia 02/10. Usadas só
// como fallback antes da configuração carregar do banco (ou se a migração
// sql/interclasses_configuracoes.sql ainda não tiver rodado) — o professor
// edita o prazo de verdade pelo painel "Configurar prazo de inscrição".
const INSCRICOES_INICIO_PADRAO = new Date('2026-09-11T00:00:00');
const INSCRICOES_FIM_PADRAO = new Date('2026-10-02T23:59:59');
const CONGRESSO_TECNICO_PADRAO = '02/10/2026';

function formatarDataBR(d: Date) {
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

// Só a parte da data (AAAA-MM-DD) no fuso local — pra popular <input type="date">
// a partir de um timestamp ISO guardado no banco, sem risco de virar o dia
// errado por causa de fuso (evita usar toISOString, que é sempre UTC).
function isoParaDataInput(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Badge curto de risco — só aparece pra atencao/inapto (apto/transferido não
// precisam poluir a lista, o professor já espera que a maioria esteja ok).
function BadgeElegibilidade({ elegibilidade }: { elegibilidade?: ElegibilidadeInterclasses }) {
  if (!elegibilidade || elegibilidade.status === 'apto') return null;
  if (elegibilidade.status === 'transferido' || elegibilidade.status === 'remanejado') {
    return (
      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full flex-shrink-0 bg-gray-100 text-gray-500" title={ELEGIBILIDADE_LABEL[elegibilidade.status]}>
        {elegibilidade.status === 'transferido' ? '🚫 Transferido' : '↪️ Remanejado'}
      </span>
    );
  }
  const inapto = elegibilidade.status === 'inapto';
  return (
    <span
      className={cn('text-[10px] font-bold px-1.5 py-0.5 rounded-full flex-shrink-0', inapto ? 'bg-error-container text-error' : 'bg-amber-100 text-amber-700')}
      title={`${elegibilidade.notas_vermelhas_final} nota(s) vermelha(s) após a recuperação`}
    >
      {inapto ? `🚫 Inapto (${elegibilidade.notas_vermelhas_final} vermelhas)` : '⚠️ Atenção (1 nota)'}
    </span>
  );
}

function LinhaAlunoSelecao({ aluno, marcado, valorCamisa, onToggle, onCamisaChange, grande, mostrarTurma, elegibilidade }: {
  aluno: AlunoOficial; marcado: boolean; valorCamisa?: string;
  onToggle: () => void; onCamisaChange: (v: string) => void; grande?: boolean; mostrarTurma?: boolean;
  elegibilidade?: ElegibilidadeInterclasses;
}) {
  return (
    <label className={cn('flex items-center gap-2 cursor-pointer hover:bg-gray-50', marcado && 'bg-primary/5', grande ? 'px-4 py-3.5' : 'px-3 py-2')}>
      <input type="checkbox" checked={marcado} onChange={onToggle} className={cn('accent-primary flex-shrink-0', grande ? 'w-6 h-6' : 'w-4 h-4')} />
      <span className={cn('flex-1 min-w-0 text-on-surface break-words leading-tight', grande ? 'text-base sm:text-lg' : 'text-sm')}>{aluno.nome}</span>
      <BadgeElegibilidade elegibilidade={elegibilidade} />
      {mostrarTurma && <span className={cn('text-primary/70 font-mono font-semibold flex-shrink-0', grande ? 'text-sm' : 'text-[11px]')}>{aluno.turma_id}</span>}
      {aluno.numero_chamada != null && <span className={cn('text-gray-400 flex-shrink-0', grande ? 'text-sm' : 'text-xs')}><span className="hidden sm:inline">chamada </span>#{aluno.numero_chamada}</span>}
      {marcado && (
        <input
          type="number" min="1"
          value={valorCamisa ?? ''}
          onChange={e => onCamisaChange(e.target.value)}
          onClick={e => e.stopPropagation()}
          title="Número da camisa"
          className={cn('text-center border border-gray-200 rounded-lg outline-none focus:border-primary flex-shrink-0', grande ? 'w-16 text-base py-1.5' : 'w-14 text-xs py-1')}
        />
      )}
    </label>
  );
}

export function InscricaoAlunos({ edicao, modalidade, inscricoes, turmas, loading, onRefetch, modoPublico = false }: Props) {
  const [form, setForm] = useState(FORM_VAZIO);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [alunoIdVinculado, setAlunoIdVinculado] = useState<string | null>(null);
  // Uma ou mais turmas marcadas de uma vez (professor combina salas, ex.:
  // 6ºA + 6ºB, quando a regra de elegibilidade — mais de uma nota vermelha
  // não participa — deixa alguma turma sozinha sem o mínimo de jogadores).
  const [turmasSelecionadas, setTurmasSelecionadas] = useState<string[]>([]);
  const [alunosDaTurma, setAlunosDaTurma] = useState<AlunoOficial[]>([]);
  // Seleção múltipla — aluno.id -> nº de camisa (texto) — usada quando a turma
  // tem alunos cadastrados oficialmente (permite marcar vários de uma vez em
  // vez de inscrever um por um).
  const [selecionados, setSelecionados] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);
  const [excluindoId, setExcluindoId] = useState<string | null>(null);
  // Marcados na tabela de "Alunos Inscritos" pra excluir vários de uma vez
  // (ex.: ajustar um time que passou do máximo de jogadores) — não confundir
  // com `selecionados`, que é a lista de seleção do formulário de inscrição.
  const [selecionadosLote, setSelecionadosLote] = useState<Set<string>>(new Set());
  const [excluindoLote, setExcluindoLote] = useState(false);

  // Prazo de inscrição (início/fim/desativação manual) — editável pelo
  // professor, em vez de fixo no código (ver INSCRICOES_INICIO_PADRAO acima).
  const [config, setConfig] = useState<ConfigInterclasses | null>(null);
  const [configAberta, setConfigAberta] = useState(false);
  const [editInicio, setEditInicio] = useState('');
  const [editFim, setEditFim] = useState('');
  const [editCongresso, setEditCongresso] = useState('');
  const [editDesativadas, setEditDesativadas] = useState(false);
  const [salvandoConfig, setSalvandoConfig] = useState(false);
  const [erroConfig, setErroConfig] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    buscarConfigInterclasses(edicao).then(c => {
      if (!mounted || !c) return;
      setConfig(c);
      setEditInicio(isoParaDataInput(c.inscricoes_inicio));
      setEditFim(isoParaDataInput(c.inscricoes_fim));
      setEditCongresso(c.congresso_tecnico ?? '');
      setEditDesativadas(c.inscricoes_desativadas);
    }).catch(() => { /* tabela pode não existir ainda — fica no prazo padrão */ });
    return () => { mounted = false; };
  }, [edicao]);

  async function salvarConfig() {
    if (!editInicio || !editFim) { setErroConfig('Informe as duas datas.'); return; }
    setErroConfig(null);
    setSalvandoConfig(true);
    try {
      const salvo = await salvarConfigInterclasses(edicao, {
        inscricoes_inicio: `${editInicio}T00:00:00`,
        inscricoes_fim: `${editFim}T23:59:59`,
        inscricoes_desativadas: editDesativadas,
        congresso_tecnico: editCongresso || null,
      });
      setConfig(salvo);
      setConfigAberta(false);
    } catch (e: any) {
      setErroConfig('Erro ao salvar: ' + (e?.message || 'tente novamente.'));
    } finally {
      setSalvandoConfig(false);
    }
  }

  const [busca, setBusca] = useState('');
  const [filtroTurma, setFiltroTurma] = useState('TODAS');
  const [filtroTime, setFiltroTime] = useState('TODOS');
  const [filtroGenero, setFiltroGenero] = useState('TODOS');

  // Sugestões feitas na mão em vez de <datalist> nativo — no Chrome Android
  // o datalist nativo às vezes sobrepõe/esconde o texto digitado.
  const [sugestoesTimeAbertas, setSugestoesTimeAbertas] = useState(false);

  const formRef = useRef<HTMLDivElement>(null);

  // Edição por código do time (sql/interclasses_edicao_por_codigo.sql): o
  // responsável, sem login, remove aluno/troca camisa do próprio time com o
  // código mostrado na criação. Só existe no modoPublico.
  const [codigoNovo, setCodigoNovo] = useState<{ time: string; codigo: string } | null>(null);
  const [timeEditando, setTimeEditando] = useState<{ nome: string; codigo: string } | null>(null);
  const [editTimeNome, setEditTimeNome] = useState('');
  const [editCodigo, setEditCodigo] = useState('');
  const [validandoCodigo, setValidandoCodigo] = useState(false);
  const [erroCodigo, setErroCodigo] = useState<string | null>(null);
  const [codigosTimes, setCodigosTimes] = useState<Record<string, string>>({});
  const [codigosAbertos, setCodigosAbertos] = useState(false);

  const chaveCodigoLocal = (nomeTime: string) => `interclasses_codigo_${edicao}_${modalidade}_${nomeTime.trim().toLowerCase()}`;

  // Painel do professor: código de cada time (a tabela só é legível logado).
  useEffect(() => {
    if (modoPublico) return;
    let mounted = true;
    buscarCodigosTimes(edicao).then(lista => {
      if (!mounted) return;
      const mapa: Record<string, string> = {};
      lista.filter(c => c.modalidade === modalidade).forEach(c => { mapa[c.time_norm] = c.codigo; });
      setCodigosTimes(mapa);
    }).catch(() => { /* migração ainda não rodou */ });
    return () => { mounted = false; };
  }, [modoPublico, edicao, modalidade, inscricoes]);

  // Após criar inscrições na tela pública: se o time acabou de ser criado, o
  // banco devolve o código (senão devolve null e nada aparece).
  async function gerarCodigoSeNovo(nomeTime: string) {
    if (!modoPublico) return;
    try {
      const codigo = await gerarCodigoTime(edicao, modalidade, nomeTime);
      if (codigo) {
        setCodigoNovo({ time: nomeTime, codigo });
        try { localStorage.setItem(chaveCodigoLocal(nomeTime), codigo); } catch { /* ignore */ }
      }
    } catch { /* migração ainda não rodou — inscrição segue sem código */ }
  }

  // Times criados pelo professor (ou antes da migração) ficam sem código; aqui
  // ele gera na hora. O banco só gera se o time ainda não tiver código.
  async function gerarCodigoParaProfessor(nomeTime: string) {
    try {
      const codigo = await gerarCodigoTime(edicao, modalidade, nomeTime);
      if (codigo) setCodigosTimes(prev => ({ ...prev, [nomeTime.trim().toLowerCase()]: codigo }));
      else alert('Esse time já tem código — recarregue a página.');
    } catch (e: any) {
      alert('Não foi possível gerar o código: ' + (e?.message || 'tente novamente.'));
    }
  }

  async function entrarEdicaoTime(nome: string, codigo: string) {
    setErroCodigo(null);
    setValidandoCodigo(true);
    try {
      const ok = await validarCodigoTime(edicao, modalidade, nome, codigo);
      if (!ok) { setErroCodigo('Código inválido para esse time.'); return; }
      const cod = codigo.trim().toUpperCase();
      setTimeEditando({ nome, codigo: cod });
      setForm(f => ({ ...f, nomeTime: nome }));
      try { localStorage.setItem(chaveCodigoLocal(nome), cod); } catch { /* ignore */ }
    } catch (e: any) {
      setErroCodigo('Erro ao validar: ' + (e?.message || 'tente novamente.'));
    } finally {
      setValidandoCodigo(false);
    }
  }

  async function removerAlunoDoTime(a: InscricaoInterclasses) {
    if (!timeEditando || !window.confirm(`Remover ${a.nome_completo} do time?`)) return;
    setErro(null);
    try {
      await removerAlunoComCodigo(timeEditando.codigo, a.id);
      await onRefetch();
    } catch (e: any) {
      setErro(e?.message || 'Erro ao remover o aluno.');
    }
  }

  async function salvarCamisaDoTime(a: InscricaoInterclasses, valor: string) {
    if (!timeEditando) return;
    const camisa = parseInt(valor, 10);
    if (!Number.isInteger(camisa) || camisa <= 0 || camisa === a.numero_camisa) return;
    setErro(null);
    try {
      await atualizarCamisaComCodigo(timeEditando.codigo, a.id, camisa);
    } catch (e: any) {
      const msg: string = e?.message || '';
      setErro(msg.includes('uq_interclasses_time_camisa') || msg.includes('duplicate')
        ? `A camisa ${camisa} já está em uso nesse time.` : (msg || 'Erro ao trocar a camisa.'));
    }
    await onRefetch();
  }

  // Alunos já cadastrados oficialmente nas turmas selecionadas (uma ou mais)
  // — usados para a lista de seleção múltipla (ou, se nenhuma turma marcada
  // tiver cadastro oficial, ficam vazios e cai no modo de digitação manual).
  useEffect(() => {
    if (editingId || turmasSelecionadas.length === 0) { setAlunosDaTurma([]); return; }
    let mounted = true;
    // Transferidos/remanejados (situação na tabela notas) não entram na lista.
    Promise.all([
      Promise.all(turmasSelecionadas.map(t => buscarAlunos(t))),
      buscarChavesTransferidos(turmasSelecionadas).catch(() => new Set<string>()),
    ]).then(([resultados, transferidos]) => {
      if (mounted) setAlunosDaTurma((resultados.flat() as AlunoOficial[]).filter(a => !transferidos.has(chaveTurmaNomeSemAcento(a.turma_id, a.nome))));
    });
    return () => { mounted = false; };
  }, [turmasSelecionadas, editingId]);

  // Elegibilidade (regra de notas vermelhas) das turmas marcadas — só no
  // painel do professor. Na tela pública (aluno se inscrevendo sozinho) não
  // faz sentido expor pra ele mesmo se está "sugerido para corte".
  const [elegibilidadePorAluno, setElegibilidadePorAluno] = useState<Record<string, ElegibilidadeInterclasses>>({});
  useEffect(() => {
    if (modoPublico || turmasSelecionadas.length === 0) { setElegibilidadePorAluno({}); return; }
    let mounted = true;
    buscarElegibilidadeInterclasses(edicao, turmasSelecionadas).then(lista => {
      if (!mounted) return;
      const mapa: Record<string, ElegibilidadeInterclasses> = {};
      lista.forEach(e => {
        if (e.aluno_id) mapa[e.aluno_id] = e;
        mapa[chaveElegibilidade(e.turma_id, e.nome)] = e;
      });
      setElegibilidadePorAluno(mapa);
    });
    return () => { mounted = false; };
  }, [turmasSelecionadas, modoPublico, edicao]);

  function elegibilidadeDoAluno(aluno: { id: string; nome: string; turma_id: string }): ElegibilidadeInterclasses | undefined {
    return elegibilidadePorAluno[aluno.id] ?? elegibilidadePorAluno[chaveElegibilidade(aluno.turma_id, aluno.nome)];
  }

  function elegibilidadePorNomeDigitado(nome: string, turmaId: string): ElegibilidadeInterclasses | undefined {
    if (!nome.trim() || !turmaId) return undefined;
    return elegibilidadePorAluno[chaveElegibilidade(turmaId, nome)];
  }

  // A cada troca nas turmas marcadas, a seleção múltipla anterior não faz mais sentido.
  useEffect(() => { setSelecionados({}); }, [turmasSelecionadas]);

  // Cadastro manual (sem lista oficial) continua exigindo uma única turma
  // por aluno digitado — mantém form.turmaId sincronizado só quando dá pra
  // saber qual é (exatamente uma turma marcada) e fora do modo de edição.
  useEffect(() => {
    if (editingId) return;
    setForm(f => ({ ...f, turmaId: turmasSelecionadas.length === 1 ? turmasSelecionadas[0] : '' }));
  }, [turmasSelecionadas, editingId]);

  const usaListaOficial = !editingId && alunosDaTurma.length > 0;

  function handleTurmaChange(turmaId: string) {
    setForm(f => ({ ...f, turmaId, nomeCompleto: '', numeroChamada: '' }));
    setAlunoIdVinculado(null);
  }

  function toggleTurma(turmaId: string) {
    setTurmasSelecionadas(prev => prev.includes(turmaId) ? prev.filter(t => t !== turmaId) : [...prev, turmaId]);
  }

  function selecionarTimeSugestao(nome: string) {
    setForm(f => ({ ...f, nomeTime: nome }));
    setSugestoesTimeAbertas(false);
  }

  // Não reseta turmaId/nomeTime — depois de inscrever, o professor continua
  // adicionando mais alunos da mesma turma pro mesmo time, sem ter que
  // reselecionar tudo de novo a cada aluno.
  function limparFormulario() {
    setForm(f => ({ ...FORM_VAZIO, turmaId: f.turmaId, nomeTime: f.nomeTime }));
    setEditingId(null);
    setAlunoIdVinculado(null);
    setSelecionados({});
  }

  function iniciarEdicao(insc: InscricaoInterclasses) {
    setEditingId(insc.id);
    setAlunoIdVinculado(insc.aluno_id);
    setTurmasSelecionadas([insc.turma_id]);
    setForm({
      nomeCompleto: insc.nome_completo,
      turmaId: insc.turma_id,
      numeroChamada: String(insc.numero_chamada),
      numeroCamisa: String(insc.numero_camisa),
      nomeTime: insc.nome_time,
    });
    setErro(null);
    setSucesso(null);
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // Camisas já usadas nesse time (edição atual) — usado tanto pra sugerir o
  // próximo número livre quanto pra barrar duplicidade.
  function camisasUsadasNoTime(nomeTime: string, ignorarId?: string | null): Set<number> {
    const norm = nomeTime.trim().toLowerCase();
    const usadas = new Set<number>();
    inscricoes.forEach(i => {
      if (i.id !== ignorarId && i.nome_time.trim().toLowerCase() === norm) usadas.add(i.numero_camisa);
    });
    return usadas;
  }

  function proximaCamisaLivre(usadas: Set<number>): number {
    let n = 1;
    while (usadas.has(n)) n++;
    return n;
  }

  // Aluno sem numero_chamada = nao esta mais ativo na turma (transferido/saiu
  // -- ver zeramento em massa feito na atualizacao do Simaed). Nao faz sentido
  // oferece-lo como opcao de inscricao no Interclasses.
  const alunosDisponiveis = useMemo(
    () => alunosDaTurma.filter(a => a.numero_chamada != null && !inscricoes.some(i => i.aluno_id === a.id)),
    [alunosDaTurma, inscricoes]
  );

  const alunosPorGenero = useMemo(() => ({
    M: alunosDisponiveis.filter(a => a.sexo === 'M'),
    F: alunosDisponiveis.filter(a => a.sexo === 'F'),
    semGenero: alunosDisponiveis.filter(a => !a.sexo),
  }), [alunosDisponiveis]);

  function marcarComProximaCamisa(prev: Record<string, string>, aluno: AlunoOficial): Record<string, string> {
    const usadas = camisasUsadasNoTime(form.nomeTime);
    Object.values(prev).forEach(v => { const n = parseInt(v, 10); if (!isNaN(n)) usadas.add(n); });
    return { ...prev, [aluno.id]: String(proximaCamisaLivre(usadas)) };
  }

  function toggleSelecionado(aluno: AlunoOficial) {
    setSelecionados(prev => {
      if (aluno.id in prev) {
        const next = { ...prev };
        delete next[aluno.id];
        return next;
      }
      return marcarComProximaCamisa(prev, aluno);
    });
  }

  function alternarGrupo(alunosDoGrupo: AlunoOficial[]) {
    const todosMarcados = alunosDoGrupo.length > 0 && alunosDoGrupo.every(a => a.id in selecionados);
    setSelecionados(prev => {
      let next = { ...prev };
      if (todosMarcados) {
        alunosDoGrupo.forEach(a => { delete next[a.id]; });
      } else {
        alunosDoGrupo.forEach(a => { if (!(a.id in next)) next = marcarComProximaCamisa(next, a); });
      }
      return next;
    });
  }

  function validar(): string | null {
    const nome = form.nomeCompleto.trim();
    if (!nome) return 'Informe o nome completo do aluno.';
    if (!form.turmaId) return 'Selecione a turma.';
    const chamada = parseInt(form.numeroChamada, 10);
    if (!Number.isInteger(chamada) || chamada <= 0 || String(chamada) !== form.numeroChamada.trim()) {
      return 'Informe um número de chamada válido (inteiro positivo).';
    }
    const camisa = parseInt(form.numeroCamisa, 10);
    if (!Number.isInteger(camisa) || camisa <= 0 || String(camisa) !== form.numeroCamisa.trim()) {
      return 'Informe um número de camisa válido (inteiro positivo).';
    }
    const time = form.nomeTime.trim();
    if (!time) return 'Informe o nome do time.';

    const nomeNorm = nome.toLowerCase();
    const timeNorm = time.toLowerCase();

    const duplicadoAluno = inscricoes.some(i => i.id !== editingId && (
      (alunoIdVinculado && i.aluno_id === alunoIdVinculado) ||
      (!alunoIdVinculado && i.turma_id === form.turmaId && i.nome_completo.trim().toLowerCase() === nomeNorm)
    ));
    if (duplicadoAluno) return `${nome} já está inscrito no Interclasses IOP ${edicao}.`;

    const camisaDuplicada = inscricoes.some(i => i.id !== editingId &&
      i.nome_time.trim().toLowerCase() === timeNorm && i.numero_camisa === camisa);
    if (camisaDuplicada) return `O número da camisa ${camisa} já está sendo utilizado por outro aluno do time ${time}.`;

    const jogadoresNoTime = inscricoes.filter(i => i.id !== editingId && i.nome_time.trim().toLowerCase() === timeNorm).length;
    if (jogadoresNoTime >= maximoJogadoresPara(modalidade)) return `O time "${time}" já atingiu o máximo de ${maximoJogadoresPara(modalidade)} jogadores.`;

    return null;
  }

  // Envio de UM registro por vez — usado pra editar uma inscrição existente,
  // ou pra inscrever manualmente em turmas sem cadastro oficial de alunos.
  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const msgErro = validar();
    if (msgErro) { setErro(msgErro); setSucesso(null); return; }

    // Aviso (não bloqueia) quando o aluno está "Inapto" pela regra de notas
    // vermelhas — o professor decide se inscreve mesmo assim (ex.: exceção
    // liberada pela Gestão) ou cancela pra cortar a inscrição.
    const elegibilidadeAtual = alunoIdVinculado
      ? elegibilidadePorAluno[alunoIdVinculado]
      : elegibilidadePorNomeDigitado(form.nomeCompleto, form.turmaId);
    if (elegibilidadeAtual?.status === 'inapto') {
      const confirmar = window.confirm(
        `⚠️ ${form.nomeCompleto.trim()} está marcado como INAPTO (${elegibilidadeAtual.notas_vermelhas_final} notas vermelhas após a recuperação) e sugerido para corte.\n\nConfirma a inscrição mesmo assim?`
      );
      if (!confirmar) return;
    }

    setErro(null);
    setSalvando(true);
    try {
      const payload = {
        edicao,
        aluno_id: alunoIdVinculado,
        nome_completo: form.nomeCompleto.trim(),
        turma_id: form.turmaId,
        numero_chamada: parseInt(form.numeroChamada, 10),
        numero_camisa: parseInt(form.numeroCamisa, 10),
        nome_time: form.nomeTime.trim(),
        modalidade,
        categoria: categoriaFromTurma(form.turmaId),
      };
      if (editingId) {
        await atualizarInscricaoInterclasses(editingId, payload);
        setSucesso('Inscrição atualizada com sucesso!');
      } else {
        await criarInscricaoInterclasses(payload);
        setSucesso(`Aluno inscrito com sucesso no Interclasses IOP ${edicao}!`);
        await gerarCodigoSeNovo(payload.nome_time);
      }
      await onRefetch();
      limparFormulario();
      setTimeout(() => setSucesso(null), 3500);
    } catch (e: any) {
      setErro('Erro ao salvar inscrição: ' + (e?.message || 'tente novamente.'));
    } finally {
      setSalvando(false);
    }
  }

  // Envio de VÁRIOS alunos marcados na lista oficial da turma de uma vez só.
  async function handleSubmitLote(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    setSucesso(null);

    const nomeTime = form.nomeTime.trim();
    if (!nomeTime) { setErro('Informe o nome do time.'); return; }
    const ids = Object.keys(selecionados);
    if (ids.length === 0) { setErro('Selecione ao menos um aluno da lista.'); return; }

    const usadas = camisasUsadasNoTime(nomeTime);
    const vistoNoLote = new Set<number>();
    const erros: string[] = [];
    const validos: { aluno: AlunoOficial; camisa: number }[] = [];

    for (const id of ids) {
      const aluno = alunosDaTurma.find(a => a.id === id);
      if (!aluno) continue;
      if (!aluno.numero_chamada || aluno.numero_chamada <= 0) {
        erros.push(`${aluno.nome}: sem número de chamada cadastrado`);
        continue;
      }
      const camisa = parseInt(selecionados[id], 10);
      if (!Number.isInteger(camisa) || camisa <= 0) {
        erros.push(`${aluno.nome}: número de camisa inválido`);
        continue;
      }
      if (usadas.has(camisa) || vistoNoLote.has(camisa)) {
        erros.push(`${aluno.nome}: camisa ${camisa} já em uso no time`);
        continue;
      }
      vistoNoLote.add(camisa);
      validos.push({ aluno, camisa });
    }

    // Trava do máximo de jogadores por time — sem isso, marcar "todos" numa
    // seleção com várias turmas combinadas cria um time gigante (ex.: 17-24
    // jogadoras) em vez dos ~10 de um time de verdade. Cabe o que der pra
    // caber e o resto vira aviso (nada é perdido — o professor cria outro
    // time com um nome diferente pro restante).
    const timeNorm = nomeTime.trim().toLowerCase();
    const jogadoresNoTimeAtual = inscricoes.filter(i => i.nome_time.trim().toLowerCase() === timeNorm).length;
    const vagasRestantes = Math.max(0, maximoJogadoresPara(modalidade) - jogadoresNoTimeAtual);
    const cabem = validos.slice(0, vagasRestantes);
    const naoCoube = validos.slice(vagasRestantes);
    naoCoube.forEach(({ aluno }) => erros.push(`${aluno.nome}: não coube no time (máximo ${maximoJogadoresPara(modalidade)} jogadores) — crie outro time pro restante`));
    validos.length = 0; validos.push(...cabem);

    if (validos.length === 0) { setErro(erros.join(' | ') || 'Nenhum aluno válido para inscrever.'); return; }

    // Mesmo aviso (não bloqueia) da inscrição individual, mas juntando todos
    // os "Inapto" marcados nesse lote num confirm só.
    const inaptosNoLote = validos.filter(({ aluno }) => elegibilidadeDoAluno(aluno)?.status === 'inapto');
    if (inaptosNoLote.length > 0) {
      const nomes = inaptosNoLote.map(({ aluno }) => aluno.nome).join(', ');
      const confirmar = window.confirm(
        `⚠️ ${nomes} ${inaptosNoLote.length === 1 ? 'está marcado' : 'estão marcados'} como INAPTO (2+ notas vermelhas após a recuperação) e sugerido(s) para corte.\n\nConfirma a inscrição mesmo assim?`
      );
      if (!confirmar) return;
    }

    setSalvando(true);
    try {
      for (const { aluno, camisa } of validos) {
        await criarInscricaoInterclasses({
          edicao,
          aluno_id: aluno.id,
          nome_completo: aluno.nome,
          turma_id: aluno.turma_id,
          numero_chamada: aluno.numero_chamada!,
          numero_camisa: camisa,
          nome_time: nomeTime,
          modalidade,
          categoria: categoriaFromTurma(aluno.turma_id),
          genero: aluno.sexo,
        });
      }
      await gerarCodigoSeNovo(nomeTime);
      await onRefetch();
      setSelecionados({});
      setSucesso(`${validos.length} aluno(s) inscrito(s) com sucesso!${erros.length ? ` ${erros.length} ignorado(s).` : ''}`);
      setTimeout(() => setSucesso(null), 4500);
      if (erros.length) setErro(erros.join(' | '));
    } catch (e: any) {
      setErro('Erro ao inscrever alunos: ' + (e?.message || 'tente novamente.'));
    } finally {
      setSalvando(false);
    }
  }

  async function excluir(insc: InscricaoInterclasses) {
    if (!window.confirm(`Excluir a inscrição de "${insc.nome_completo}"? Essa ação não pode ser desfeita.`)) return;
    setExcluindoId(insc.id);
    try {
      await excluirInscricaoInterclasses(insc.id);
      await onRefetch();
      if (editingId === insc.id) limparFormulario();
    } catch (e) {
      alert('Erro ao excluir a inscrição. Tente novamente.');
    } finally {
      setExcluindoId(null);
    }
  }

  function toggleSelecionadoLote(id: string) {
    setSelecionadosLote(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  // Ajusta um time que passou do máximo (ou remove quem entrou errado) sem
  // precisar excluir aluno por aluno — marca vários na tabela filtrada e
  // apaga tudo de uma vez, com uma única confirmação.
  async function excluirSelecionadosLote() {
    const ids = listaFiltrada.filter(i => selecionadosLote.has(i.id)).map(i => i.id);
    if (ids.length === 0) return;
    if (!window.confirm(`Excluir ${ids.length} inscrição(ões) selecionada(s)? Essa ação não pode ser desfeita.`)) return;
    setExcluindoLote(true);
    try {
      for (const id of ids) await excluirInscricaoInterclasses(id);
      setSelecionadosLote(new Set());
      if (editingId && ids.includes(editingId)) limparFormulario();
      await onRefetch();
    } catch (e) {
      alert('Erro ao excluir as inscrições selecionadas. Tente novamente.');
    } finally {
      setExcluindoLote(false);
    }
  }

  const [limpandoTudo, setLimpandoTudo] = useState(false);
  const [linkCopiado, setLinkCopiado] = useState(false);
  const [linkResultadosCopiado, setLinkResultadosCopiado] = useState(false);

  const linkInscricaoPublico = typeof window !== 'undefined' ? `${window.location.origin}/interclasses/inscricao` : '';
  const linkResultadosPublico = typeof window !== 'undefined' ? `${window.location.origin}/interclasses/resultados` : '';

  async function copiarLinkInscricao() {
    try {
      await navigator.clipboard.writeText(linkInscricaoPublico);
      setLinkCopiado(true);
      setTimeout(() => setLinkCopiado(false), 2500);
    } catch {
      alert('Não foi possível copiar. Copie manualmente:\n\n' + linkInscricaoPublico);
    }
  }

  async function copiarLinkResultados() {
    try {
      await navigator.clipboard.writeText(linkResultadosPublico);
      setLinkResultadosCopiado(true);
      setTimeout(() => setLinkResultadosCopiado(false), 2500);
    } catch {
      alert('Não foi possível copiar. Copie manualmente:\n\n' + linkResultadosPublico);
    }
  }

  const linkWhatsappResultados = `https://wa.me/?text=${encodeURIComponent(
    `🏆 *Interclasses ${edicao} — Instituto Odilon Pratagi*\n\n` +
    `Acompanhe os jogos, placares ao vivo e a classificação, sem precisar de login:\n` +
    `👉 ${linkResultadosPublico}\n\n` +
    `_Instituto Odilon Pratagi — Brasiléia/AC_`
  )}`;

  async function limparTudo() {
    if (inscricoes.length === 0) return;
    if (!window.confirm(`Isso vai apagar TODAS as ${inscricoes.length} inscrições do Interclasses ${edicao}. Essa ação não pode ser desfeita. Confirmar?`)) return;
    if (!window.confirm('Tem certeza mesmo? Não tem como recuperar depois.')) return;
    setLimpandoTudo(true);
    try {
      await limparInscricoesInterclasses(edicao);
      await onRefetch();
      limparFormulario();
    } catch (e) {
      alert('Erro ao limpar as inscrições. Tente novamente.');
    } finally {
      setLimpandoTudo(false);
    }
  }

  // Nomes de time já usados, um por equipe (ignorando maiúsculas/espaços — mesma
  // lógica de agrupamento da aba Equipes), pra alimentar sugestão e filtro.
  const timesUnicos = useMemo(() => agruparPorTime(inscricoes).map(e => e.nomeTime), [inscricoes]);

  const sugestoesTime = useMemo(() => {
    const termo = form.nomeTime.trim().toLowerCase();
    return timesUnicos.filter(t => !termo || t.toLowerCase().includes(termo));
  }, [timesUnicos, form.nomeTime]);

  const listaFiltrada = useMemo(() => {
    const buscaNorm = busca.trim().toLowerCase();
    const filtroTimeNorm = filtroTime.trim().toLowerCase();
    return inscricoes.filter(i =>
      (!buscaNorm || i.nome_completo.toLowerCase().includes(buscaNorm)) &&
      (filtroTurma === 'TODAS' || i.turma_id === filtroTurma) &&
      (filtroTime === 'TODOS' || i.nome_time.trim().toLowerCase() === filtroTimeNorm) &&
      (filtroGenero === 'TODOS' || i.genero === filtroGenero)
    );
  }, [inscricoes, busca, filtroTurma, filtroTime, filtroGenero]);

  const filtrosAtivos = busca.trim() !== '' || filtroTurma !== 'TODAS' || filtroTime !== 'TODOS' || filtroGenero !== 'TODOS';
  const corModalidade = modalidadeConfig(modalidade).cor;
  const equipesFiltradas = useMemo(() => agruparPorTime(listaFiltrada), [listaFiltrada]);

  const agora = new Date();
  const inicioEfetivo = config ? new Date(config.inscricoes_inicio) : INSCRICOES_INICIO_PADRAO;
  const fimEfetivo = config ? new Date(config.inscricoes_fim) : INSCRICOES_FIM_PADRAO;
  const congressoEfetivo = config?.congresso_tecnico ? formatarDataBR(new Date(`${config.congresso_tecnico}T00:00:00`)) : CONGRESSO_TECNICO_PADRAO;
  const desativadasManualmente = config?.inscricoes_desativadas ?? false;
  const prazoVencido = agora > fimEfetivo;
  const inscricoesEncerradas = desativadasManualmente || prazoVencido;

  return (
    <div className="flex flex-col gap-4">
      <div className={cn(
        'rounded-2xl border px-4 py-3 flex items-center gap-3',
        modoPublico
          ? 'bg-white border-gray-100 shadow-sm'
          : inscricoesEncerradas ? 'bg-gray-50 border-gray-200' : 'bg-blue-50 border-blue-200'
      )}>
        <Calendar className={cn('w-5 h-5 shrink-0', inscricoesEncerradas ? 'text-gray-500' : 'text-blue-600')} />
        <div>
          <p className={cn('text-sm font-semibold', inscricoesEncerradas ? 'text-gray-700' : 'text-blue-900')}>
            {desativadasManualmente ? 'Inscrições desativadas' : inscricoesEncerradas ? 'Inscrições encerradas' : `Inscrições abertas até ${formatarDataBR(fimEfetivo)}`}
          </p>
          <p className={cn('text-xs', inscricoesEncerradas ? 'text-gray-500' : 'text-blue-700')}>
            Período: {formatarDataBR(inicioEfetivo)} a {formatarDataBR(fimEfetivo)} · Congresso Técnico no dia {congressoEfetivo}
          </p>
        </div>
      </div>

      {!modoPublico && (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
          <button type="button" onClick={() => setConfigAberta(a => !a)} className="w-full flex items-center justify-between">
            <h3 className="font-bold text-on-surface text-sm flex items-center gap-1.5">
              <Settings className="w-4 h-4 text-primary" /> Configurar prazo de inscrição
            </h3>
            {configAberta ? <ChevronUp className="w-4 h-4 text-gray-400" /> : <ChevronDown className="w-4 h-4 text-gray-400" />}
          </button>
          {configAberta && (
            <div className="flex flex-col gap-3 mt-3">
              <div className="flex gap-3">
                <div className="flex-1">
                  <label className="text-xs font-semibold text-gray-500 mb-1 block">Início</label>
                  <input type="date" value={editInicio} onChange={e => setEditInicio(e.target.value)}
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-sm text-on-surface outline-none focus:border-primary" />
                </div>
                <div className="flex-1">
                  <label className="text-xs font-semibold text-gray-500 mb-1 block">Fim</label>
                  <input type="date" value={editFim} onChange={e => setEditFim(e.target.value)}
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-sm text-on-surface outline-none focus:border-primary" />
                </div>
              </div>
              <div>
                <label className="text-xs font-semibold text-gray-500 mb-1 block">Congresso Técnico</label>
                <input type="date" value={editCongresso} onChange={e => setEditCongresso(e.target.value)}
                  className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-sm text-on-surface outline-none focus:border-primary" />
              </div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={editDesativadas} onChange={e => setEditDesativadas(e.target.checked)} className="accent-error w-4 h-4" />
                <span className="text-sm text-on-surface">Desativar inscrições manualmente (ignora as datas acima)</span>
              </label>
              {erroConfig && <p className="text-xs text-error font-medium">⚠️ {erroConfig}</p>}
              <button
                type="button"
                onClick={salvarConfig}
                disabled={salvandoConfig}
                className="w-full py-2.5 rounded-xl bg-primary hover:bg-primary-dark disabled:opacity-50 text-white text-sm font-bold transition-colors"
              >
                {salvandoConfig ? 'Salvando...' : 'Salvar prazo'}
              </button>
            </div>
          )}
        </div>
      )}

      {!modoPublico && (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
          <h3 className="font-bold text-on-surface text-sm mb-1 flex items-center gap-1.5">
            <Link2 className="w-4 h-4 text-primary" /> Link público de inscrição
          </h3>
          <p className="text-xs text-gray-500 mb-3">
            Compartilhe esse link com os alunos — eles se inscrevem sozinhos, sem precisar de login. Cada aluno escolhe a modalidade dentro da página.
          </p>
          <div className="flex items-center gap-2 mb-2">
            <input
              readOnly
              value={linkInscricaoPublico}
              onFocus={e => e.target.select()}
              className="flex-1 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs text-gray-600 outline-none"
            />
            <button
              onClick={copiarLinkInscricao}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-primary hover:bg-primary-dark text-white text-xs font-bold transition-colors flex-shrink-0"
            >
              {linkCopiado ? <Check className="w-3.5 h-3.5" /> : <Link2 className="w-3.5 h-3.5" />}
              {linkCopiado ? 'Copiado!' : 'Copiar'}
            </button>
          </div>
          <div className="mt-3 pt-3 border-t border-gray-100">
            <p className="text-[11px] text-gray-400 mb-2">
              Pra alunos e líderes de turma acompanharem jogos e classificação sem login:
            </p>
            <div className="flex items-center gap-2 mb-2">
              <input
                readOnly
                value={linkResultadosPublico}
                onFocus={e => e.target.select()}
                className="flex-1 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs text-gray-600 outline-none"
              />
              <button
                onClick={copiarLinkResultados}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-primary hover:bg-primary-dark text-white text-xs font-bold transition-colors flex-shrink-0"
              >
                {linkResultadosCopiado ? <Check className="w-3.5 h-3.5" /> : <Link2 className="w-3.5 h-3.5" />}
                {linkResultadosCopiado ? 'Copiado!' : 'Copiar'}
              </button>
            </div>
            <a
              href={linkWhatsappResultados}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl font-bold text-white text-xs transition-all active:scale-95"
              style={{ background: '#25D366' }}
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
              </svg>
              Compartilhar no WhatsApp
            </a>
          </div>
        </div>
      )}

      {!modoPublico && timesUnicos.length > 0 && (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
          <button type="button" onClick={() => setCodigosAbertos(a => !a)} className="w-full flex items-center justify-between">
            <h3 className="font-bold text-on-surface text-sm">🔑 Códigos de edição dos times</h3>
            {codigosAbertos ? <ChevronUp className="w-4 h-4 text-gray-400" /> : <ChevronDown className="w-4 h-4 text-gray-400" />}
          </button>
          {codigosAbertos && (
            <div className="mt-3">
              <p className="text-[11px] text-gray-500 mb-2">Com o código, o responsável remove alunos e troca camisa do time pela página pública. Passe pra quem perdeu o código.</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {timesUnicos.map(t => (
                  <div key={t} className="flex items-center justify-between bg-gray-50 rounded-lg px-3 py-1.5 text-xs">
                    <span className="truncate text-on-surface">{t}</span>
                    {codigosTimes[t.trim().toLowerCase()]
                      ? <span className="font-mono font-bold tracking-widest text-primary">{codigosTimes[t.trim().toLowerCase()]}</span>
                      : <button type="button" onClick={() => gerarCodigoParaProfessor(t)} className="font-bold text-primary underline">Gerar código</button>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {modoPublico && codigoNovo && (
        <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-5 text-center">
          <p className="text-sm font-semibold text-amber-900">Código para editar o time "{codigoNovo.time}"</p>
          <p className="text-4xl font-extrabold tracking-widest my-2 text-amber-900">{codigoNovo.codigo}</p>
          <p className="text-xs text-amber-700 mb-3">Anote ou tire print. Com ele você remove alunos e troca camisa depois. Se perder, peça ao professor.</p>
          <button type="button" onClick={() => setCodigoNovo(null)} className="px-5 py-2 rounded-xl bg-amber-500 text-white text-sm font-bold">Anotei</button>
        </div>
      )}

      {modoPublico && !inscricoesEncerradas && timesUnicos.length > 0 && (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
          {timeEditando ? (
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-on-surface">✏️ Editando o time <span className="text-primary">{timeEditando.nome}</span></p>
              <button type="button" onClick={() => { setTimeEditando(null); setEditCodigo(''); }} className="text-xs text-gray-500 hover:text-error flex items-center gap-1">
                <X className="w-3.5 h-3.5" /> Sair
              </button>
            </div>
          ) : (
            <>
              <h3 className="font-bold text-lg text-on-surface mb-1">🔑 Já inscrevi meu time</h3>
              <p className="text-xs text-gray-500 mb-3">Escolha o time e digite o código recebido na inscrição pra remover alunos, trocar camisa ou adicionar mais.</p>
              <div className="flex flex-col gap-2">
                <select
                  value={editTimeNome}
                  onChange={e => {
                    setEditTimeNome(e.target.value);
                    setErroCodigo(null);
                    try { setEditCodigo(localStorage.getItem(chaveCodigoLocal(e.target.value)) ?? ''); } catch { setEditCodigo(''); }
                  }}
                  className="w-full bg-gray-50 border border-gray-200 rounded-xl px-4 py-3 text-base text-on-surface outline-none focus:border-primary"
                >
                  <option value="">Selecione o time</option>
                  {timesUnicos.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
                <input
                  type="text" autoComplete="off" maxLength={6}
                  value={editCodigo}
                  onChange={e => setEditCodigo(e.target.value.toUpperCase())}
                  placeholder="Código do time"
                  className="w-full bg-gray-50 border border-gray-200 rounded-xl px-4 py-3 text-base font-mono tracking-widest text-on-surface outline-none focus:border-primary"
                />
                {erroCodigo && <p className="text-xs text-error font-medium">⚠️ {erroCodigo}</p>}
                <button
                  type="button"
                  disabled={!editTimeNome || editCodigo.trim().length < 6 || validandoCodigo}
                  onClick={() => entrarEdicaoTime(editTimeNome, editCodigo)}
                  className="w-full py-3 rounded-xl bg-primary disabled:opacity-50 text-white font-bold text-base"
                >
                  {validandoCodigo ? 'Verificando...' : 'Entrar e editar'}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Formulário */}
      {inscricoesEncerradas && !editingId ? (
        <div ref={formRef} className={cn('bg-white rounded-2xl border border-gray-100 shadow-sm text-center', modoPublico ? 'p-8' : 'p-6')}>
          <Calendar className="w-8 h-8 text-gray-300 mx-auto mb-2" />
          <p className="font-bold text-on-surface text-sm">{desativadasManualmente ? 'Inscrições desativadas' : 'Inscrições encerradas'}</p>
          <p className="text-xs text-gray-500 mt-1">
            {modoPublico
              ? 'Fale com o professor de Educação Física.'
              : 'Reative em "Configurar prazo de inscrição", ali em cima, pra adicionar novos alunos.'}
          </p>
        </div>
      ) : (
      <div ref={formRef} className={cn('bg-white rounded-2xl border border-gray-100 shadow-sm', modoPublico ? 'p-5' : 'p-4')}>
        <div className="flex items-center justify-between mb-3">
          <h3 className={cn('font-bold', modoPublico ? 'text-xl' : 'text-sm text-on-surface')} style={modoPublico ? { color: corModalidade } : undefined}>
            {editingId ? '✎ Editar inscrição' : modoPublico && timeEditando ? `➕ Adicionar jogador ao time ${timeEditando.nome}` : modoPublico ? '📝 Inscreva-se!' : `📝 Inscrição de Alunos — Interclasses ${edicao}`}
          </h3>
          {editingId && (
            <button onClick={limparFormulario} className="text-xs text-gray-500 hover:text-error flex items-center gap-1">
              <X className="w-3.5 h-3.5" /> Cancelar edição
            </button>
          )}
        </div>

        <form onSubmit={usaListaOficial ? handleSubmitLote : handleSubmit} className="flex flex-col gap-3">
          {editingId ? (
            <div>
              <label className={cn('font-semibold text-gray-500 mb-1 block', modoPublico ? 'text-sm' : 'text-xs')}>Turma/Série *</label>
              <select
                value={form.turmaId}
                onChange={e => handleTurmaChange(e.target.value)}
                required
                className={cn('w-full bg-gray-50 border border-gray-200 rounded-xl text-on-surface outline-none focus:border-primary', modoPublico ? 'px-4 py-3.5 text-lg' : 'px-3 py-2.5 text-sm')}
              >
                <option value="" disabled>Selecione a turma</option>
                {turmas.map(t => <option key={t} value={t}>{t}</option>)}
              </select>
              {turmas.length === 0 && (
                <p className="text-[11px] text-gray-400 mt-1">Nenhuma turma encontrada no cadastro de alunos.</p>
              )}
            </div>
          ) : (
            <div>
              <label className={cn('font-semibold text-gray-500 mb-1 block', modoPublico ? 'text-sm' : 'text-xs')}>
                Turma(s)/Série(s) * {turmasSelecionadas.length > 0 && `(${turmasSelecionadas.length} selecionada${turmasSelecionadas.length !== 1 ? 's' : ''})`}
              </label>
              <div className="flex flex-wrap gap-1.5">
                {turmas.map(t => {
                  const marcada = turmasSelecionadas.includes(t);
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => toggleTurma(t)}
                      className={cn(
                        'rounded-full font-semibold border transition',
                        modoPublico ? 'px-4 py-2 text-base' : 'px-3 py-1.5 text-sm',
                        marcada ? 'bg-primary text-white border-primary' : 'bg-gray-50 text-gray-600 border-gray-200 hover:border-primary'
                      )}
                    >
                      {t}
                    </button>
                  );
                })}
              </div>
              {turmas.length === 0 ? (
                <p className="text-[11px] text-gray-400 mt-1">Nenhuma turma encontrada no cadastro de alunos.</p>
              ) : (
                <p className="text-[11px] text-gray-400 mt-1">
                  Marque mais de uma turma pra juntar salas na hora de formar o time (ex.: turmas A e B), quando a regra de elegibilidade — mais de uma nota vermelha não participa — deixa alguma turma sem o mínimo de jogadores.
                </p>
              )}
            </div>
          )}

          <div className="relative">
            <label className={cn('font-semibold text-gray-500 mb-1 block', modoPublico ? 'text-sm' : 'text-xs')}>Nome do time *</label>
            <input
              type="text"
              autoComplete="off"
              value={form.nomeTime}
              onChange={e => { setForm(f => ({ ...f, nomeTime: e.target.value })); setSugestoesTimeAbertas(true); }}
              onFocus={() => setSugestoesTimeAbertas(true)}
              onBlur={() => setTimeout(() => setSugestoesTimeAbertas(false), 150)}
              placeholder="Ex: Os Pernas de Pau"
              required
              className={cn('w-full bg-gray-50 border border-gray-200 rounded-xl text-on-surface outline-none focus:border-primary', modoPublico ? 'px-4 py-3.5 text-lg' : 'px-3 py-2.5 text-sm')}
            />
            {sugestoesTimeAbertas && sugestoesTime.length > 0 && (
              <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-52 overflow-y-auto">
                {sugestoesTime.map(t => (
                  <button
                    key={t}
                    type="button"
                    onMouseDown={() => selecionarTimeSugestao(t)}
                    className="w-full text-left px-3 py-2 text-sm text-on-surface hover:bg-gray-50 truncate border-b border-gray-50 last:border-0"
                  >
                    {t}
                  </button>
                ))}
              </div>
            )}
            <p className="text-[11px] text-gray-400 mt-1">
              Não precisa ser igual ao nome da turma. Cada time deve ter entre {minimoJogadoresPara(modalidade)} e {maximoJogadoresPara(modalidade)} jogadores. {timesUnicos.length > 0 && 'Se o time já existe, selecione a sugestão em vez de digitar de novo — evita duplicar o time por erro de digitação.'}
            </p>
          </div>

          {usaListaOficial ? (
            <div>
              <label className={cn('font-semibold text-gray-500 mb-1 block', modoPublico ? 'text-sm' : 'text-xs')}>
                Alunos da turma * (selecione um ou mais — {Object.keys(selecionados).length} selecionado{Object.keys(selecionados).length !== 1 ? 's' : ''})
              </label>
              <div className="border border-gray-200 rounded-xl overflow-hidden max-h-80 overflow-y-auto">
                {(['M', 'F'] as const).map(genero => {
                  const alunosDoGrupo = alunosPorGenero[genero];
                  if (alunosDoGrupo.length === 0) return null;
                  const todosMarcados = alunosDoGrupo.every(a => a.id in selecionados);
                  return (
                    <div key={genero}>
                      <div className={cn('flex items-center justify-between bg-gray-50 border-b border-gray-100', modoPublico ? 'px-4 py-2.5' : 'px-3 py-1.5')}>
                        <span className={cn('font-bold text-gray-600', modoPublico ? 'text-base' : 'text-xs')}>{LABEL_GENERO[genero]}</span>
                        <button type="button" onClick={() => alternarGrupo(alunosDoGrupo)} className={cn('text-primary font-semibold hover:underline', modoPublico ? 'text-sm' : 'text-[11px]')}>
                          {todosMarcados ? 'Desmarcar todos' : 'Marcar todos'}
                        </button>
                      </div>
                      <div className="divide-y divide-gray-50">
                        {alunosDoGrupo.map(a => (
                          <LinhaAlunoSelecao key={a.id} aluno={a} marcado={a.id in selecionados} valorCamisa={selecionados[a.id]} grande={modoPublico} mostrarTurma={turmasSelecionadas.length > 1}
                            elegibilidade={elegibilidadeDoAluno(a)}
                            onToggle={() => toggleSelecionado(a)} onCamisaChange={v => setSelecionados(prev => ({ ...prev, [a.id]: v }))} />
                        ))}
                      </div>
                    </div>
                  );
                })}
                {alunosPorGenero.semGenero.length > 0 && (
                  <div>
                    {!modoPublico && (
                      <div className="px-3 py-1.5 bg-amber-50 border-b-2 border-amber-200">
                        <span className="text-xs font-bold text-amber-700">⚠️ Sem gênero marcado</span>
                        <p className="text-[10px] text-amber-600 mt-0.5">Use a tela "Marcar Gênero" (aba Turmas) pra classificar — por enquanto aparecem aqui, sem separar por menino/menina.</p>
                      </div>
                    )}
                    <div className="divide-y divide-gray-200">
                      {alunosPorGenero.semGenero.map(a => (
                        <LinhaAlunoSelecao key={a.id} aluno={a} marcado={a.id in selecionados} valorCamisa={selecionados[a.id]} grande={modoPublico} mostrarTurma={turmasSelecionadas.length > 1}
                          elegibilidade={elegibilidadeDoAluno(a)}
                          onToggle={() => toggleSelecionado(a)} onCamisaChange={v => setSelecionados(prev => ({ ...prev, [a.id]: v }))} />
                      ))}
                    </div>
                  </div>
                )}
                {alunosDisponiveis.length === 0 && (
                  <div className="px-3 py-4 text-xs text-gray-400 text-center">Todos os alunos desta turma já estão inscritos no Interclasses {edicao}.</div>
                )}
              </div>
            </div>
          ) : (
            <>
              {!editingId && turmasSelecionadas.length > 1 && (
                <p className="text-[11px] text-amber-600 -mt-1">
                  Nenhuma das turmas marcadas tem lista oficial de alunos. Pra digitar o nome na mão, marque só uma turma por vez.
                </p>
              )}
              <div>
                <label className="text-xs font-semibold text-gray-500 mb-1 block">Nome completo do aluno *</label>
                <input
                  type="text"
                  autoComplete="off"
                  value={form.nomeCompleto}
                  onChange={e => setForm(f => ({ ...f, nomeCompleto: e.target.value }))}
                  placeholder={form.turmaId ? 'Digite o nome do aluno' : 'Selecione a turma primeiro'}
                  required
                  className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-on-surface outline-none focus:border-primary"
                />
                {!modoPublico && (() => {
                  const eleg = elegibilidadePorNomeDigitado(form.nomeCompleto, form.turmaId);
                  if (!eleg || eleg.status === 'apto') return null;
                  const inapto = eleg.status === 'inapto';
                  return (
                    <p className={cn('text-[11px] font-semibold mt-1', inapto ? 'text-error' : 'text-amber-600')}>
                      {inapto
                        ? `🚫 Sugerido para corte: ${eleg.notas_vermelhas_final} notas vermelhas após a recuperação.`
                        : '⚠️ Atenção: 1 nota vermelha após a recuperação (ainda apto pela regra).'}
                    </p>
                  );
                })()}
              </div>

              <div className="flex gap-3">
                <div className="flex-1">
                  <label className="text-xs font-semibold text-gray-500 mb-1 block">Nº da chamada *</label>
                  <input
                    type="number" min="1" step="1"
                    value={form.numeroChamada}
                    onChange={e => setForm(f => ({ ...f, numeroChamada: e.target.value }))}
                    placeholder="Ex: 12"
                    required
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-on-surface outline-none focus:border-primary"
                  />
                </div>
                <div className="flex-1">
                  <label className="text-xs font-semibold text-gray-500 mb-1 block">Nº da camisa *</label>
                  <input
                    type="number" min="1" step="1"
                    value={form.numeroCamisa}
                    onChange={e => setForm(f => ({ ...f, numeroCamisa: e.target.value }))}
                    placeholder="Ex: 10"
                    required
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-on-surface outline-none focus:border-primary"
                  />
                </div>
              </div>
            </>
          )}

          {erro && (
            <div className="bg-error-container/60 border border-error/30 rounded-xl px-3 py-2 text-error text-xs font-medium">
              ⚠️ {erro}
            </div>
          )}
          {sucesso && (
            <div className="bg-secondary-container/60 border border-secondary/30 rounded-xl px-3 py-2 text-on-secondary-container text-xs font-medium flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" /> {sucesso}
            </div>
          )}

          <button
            type="submit"
            disabled={salvando || (usaListaOficial && Object.keys(selecionados).length === 0)}
            className={cn(
              'w-full rounded-xl disabled:opacity-50 text-white font-bold transition flex items-center justify-center gap-2 shadow-sm hover:brightness-95 active:brightness-90',
              modoPublico ? 'py-4 text-lg' : 'py-3 text-sm'
            )}
            style={{ background: '#f59e0b' }}
          >
            {salvando ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            {salvando
              ? 'Salvando...'
              : editingId
                ? 'Salvar Alterações'
                : usaListaOficial
                  ? `Inscrever ${Object.keys(selecionados).length} Aluno${Object.keys(selecionados).length === 1 ? '' : 's'}`
                  : 'Inscrever Aluno'}
          </button>
        </form>
      </div>
      )}

      {/* Lista + filtros */}
      <div className={cn('bg-white rounded-2xl border border-gray-100 shadow-sm', modoPublico ? 'p-5' : 'p-4')}>
        <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
          <h3 className={cn('font-bold text-on-surface', modoPublico ? 'text-lg' : 'text-sm')}>{modoPublico ? 'Times inscritos' : `Alunos Inscritos — Interclasses ${edicao}`}</h3>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">{listaFiltrada.length}/{inscricoes.length}</span>
            {!modoPublico && inscricoes.length > 0 && (
              <button
                onClick={limparTudo}
                disabled={limpandoTudo}
                className="flex items-center gap-1 text-[11px] text-error/70 hover:text-error font-medium disabled:opacity-40"
                title="Apagar todas as inscrições desta edição"
              >
                <Trash2 className="w-3 h-3" /> {limpandoTudo ? 'Limpando...' : 'Limpar tudo'}
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-2 mb-3">
          <input
            type="text"
            value={busca}
            onChange={e => setBusca(e.target.value)}
            placeholder="🔎 Buscar aluno pelo nome"
            className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs text-on-surface outline-none focus:border-primary"
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select
              value={filtroTurma}
              onChange={e => setFiltroTurma(e.target.value)}
              className="w-full min-w-0 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs text-on-surface outline-none focus:border-primary"
            >
              <option value="TODAS">Todas as turmas</option>
              {turmas.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
            <select
              value={filtroTime}
              onChange={e => setFiltroTime(e.target.value)}
              className="w-full min-w-0 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs text-on-surface outline-none focus:border-primary"
            >
              <option value="TODOS">Todos os times</option>
              {timesUnicos.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
            <select
              value={filtroGenero}
              onChange={e => setFiltroGenero(e.target.value)}
              className="w-full min-w-0 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs text-on-surface outline-none focus:border-primary"
            >
              <option value="TODOS">Meninos e meninas</option>
              <option value="M">👦 Meninos</option>
              <option value="F">👧 Meninas</option>
            </select>
          </div>
          {filtrosAtivos && (
            <button
              onClick={() => { setBusca(''); setFiltroTurma('TODAS'); setFiltroTime('TODOS'); setFiltroGenero('TODOS'); }}
              className="self-end text-xs text-gray-500 hover:text-primary"
            >
              Limpar filtros
            </button>
          )}
        </div>

        {!modoPublico && selecionadosLote.size > 0 && (
          <div className="flex items-center justify-between gap-2 bg-error-container/40 border border-error/20 rounded-xl px-3 py-2 mb-3">
            <span className="text-xs font-medium text-on-surface">{selecionadosLote.size} selecionado{selecionadosLote.size !== 1 ? 's' : ''}</span>
            <div className="flex items-center gap-3">
              <button onClick={() => setSelecionadosLote(new Set())} className="text-xs text-gray-500 hover:text-on-surface">Limpar seleção</button>
              <button
                onClick={excluirSelecionadosLote}
                disabled={excluindoLote}
                className="flex items-center gap-1 text-xs text-error font-bold hover:underline disabled:opacity-40"
              >
                <Trash2 className="w-3 h-3" /> {excluindoLote ? 'Excluindo...' : 'Excluir selecionados'}
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="flex gap-2 items-center justify-center py-8 text-gray-500 text-sm">
            <Loader2 className="w-4 h-4 animate-spin" /> Carregando inscrições...
          </div>
        ) : listaFiltrada.length === 0 ? (
          <div className="text-center text-gray-500 py-8 text-sm px-2">
            {inscricoes.length === 0
              ? 'Nenhum aluno inscrito ainda. Use o formulário acima para começar.'
              : 'Nenhuma inscrição encontrada com esses filtros.'}
          </div>
        ) : modoPublico ? (
          <div className="flex flex-col gap-4">
            {equipesFiltradas.map(eq => {
              const corTime = corDaEquipe(eq.nomeTime);
              return (
                <div key={eq.nomeTime} className="rounded-3xl border border-gray-100 shadow-sm overflow-hidden">
                  <div
                    className="flex items-center justify-between gap-2 px-4 py-3.5"
                    style={{ background: `linear-gradient(135deg, ${corTime}, ${corTime}CC)` }}
                  >
                    <span className="font-extrabold text-lg text-white truncate flex items-center gap-2">
                      <span className="text-xl">{modalidadeConfig(modalidade).icone}</span>
                      {eq.nomeTime}
                    </span>
                    <span className={cn(
                      'text-xs font-bold px-2.5 py-1 rounded-full flex-shrink-0 bg-white/90',
                      eq.completo ? 'text-secondary' : 'text-amber-700'
                    )}>
                      {eq.completo ? `✅ ${eq.alunos.length}/${maximoJogadoresPara(modalidade)}` : `⏳ ${eq.alunos.length}/${eq.minimoJogadores}`}
                    </span>
                  </div>
                  <div className="divide-y divide-gray-50">
                    {eq.alunos.map(a => (
                      <div key={a.id} className="flex items-center gap-3 px-4 py-3 hover:bg-gray-50 transition-colors">
                        {timeEditando && timeEditando.nome.trim().toLowerCase() === eq.nomeTime.trim().toLowerCase() ? (
                          <input
                            key={`${a.id}-${a.numero_camisa}`}
                            type="number" min="1" defaultValue={a.numero_camisa}
                            title="Número da camisa"
                            onBlur={async e => { const el = e.currentTarget; await salvarCamisaDoTime(a, el.value); el.value = String(a.numero_camisa); }}
                            className="w-14 text-center border-2 rounded-full py-1.5 font-extrabold text-sm outline-none focus:border-primary flex-shrink-0"
                            style={{ borderColor: corTime }}
                          />
                        ) : (
                          <span
                            className="w-9 h-9 rounded-full flex items-center justify-center text-white font-extrabold text-sm flex-shrink-0 shadow-sm"
                            style={{ background: corTime }}
                          >
                            {a.numero_camisa}
                          </span>
                        )}
                        <span className="flex-1 text-base font-medium text-on-surface truncate">{a.nome_completo}</span>
                        <span className="text-gray-400 text-xs font-semibold bg-gray-100 px-2 py-1 rounded-full flex-shrink-0">{a.turma_id}</span>
                        {timeEditando && timeEditando.nome.trim().toLowerCase() === eq.nomeTime.trim().toLowerCase() && (
                          <button type="button" onClick={() => removerAlunoDoTime(a)} title="Remover do time" className="text-gray-400 hover:text-error flex-shrink-0">
                            <Trash2 className="w-5 h-5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  {timeEditando && timeEditando.nome.trim().toLowerCase() === eq.nomeTime.trim().toLowerCase() && (
                    <button
                      type="button"
                      disabled={eq.alunos.length >= maximoJogadoresPara(modalidade)}
                      onClick={() => {
                        setForm(f => ({ ...f, nomeTime: eq.nomeTime }));
                        formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                      className="w-full flex items-center justify-center gap-2 px-4 py-3.5 text-base font-bold text-primary bg-primary/5 hover:bg-primary/10 disabled:opacity-50 disabled:cursor-not-allowed border-t border-gray-100"
                    >
                      <Plus className="w-5 h-5" />
                      {eq.alunos.length >= maximoJogadoresPara(modalidade) ? `Time completo (${maximoJogadoresPara(modalidade)}/${maximoJogadoresPara(modalidade)})` : 'Adicionar jogador'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="overflow-x-auto -mx-1">
            <table className="w-full text-xs min-w-[560px]">
              <thead>
                <tr className="text-left text-gray-500 border-b border-gray-100">
                  {!modoPublico && (
                    <th className="py-2 px-1 w-6">
                      <input
                        type="checkbox"
                        title="Marcar todos os filtrados"
                        checked={listaFiltrada.length > 0 && listaFiltrada.every(i => selecionadosLote.has(i.id))}
                        onChange={() => {
                          const todosMarcados = listaFiltrada.every(i => selecionadosLote.has(i.id));
                          setSelecionadosLote(todosMarcados ? new Set() : new Set(listaFiltrada.map(i => i.id)));
                        }}
                        className="accent-error w-3.5 h-3.5"
                      />
                    </th>
                  )}
                  <th className="py-2 px-1 font-semibold">Nº</th>
                  <th className="py-2 px-1 font-semibold">Nome completo</th>
                  <th className="py-2 px-1 font-semibold">Turma</th>
                  <th className="py-2 px-1 font-semibold">Chamada</th>
                  <th className="py-2 px-1 font-semibold">Camisa</th>
                  <th className="py-2 px-1 font-semibold">Time</th>
                  {!modoPublico && <th className="py-2 px-1 font-semibold text-right">Ações</th>}
                </tr>
              </thead>
              <tbody>
                {listaFiltrada.map((insc, i) => (
                  <tr key={insc.id} className="border-b border-gray-50 last:border-0">
                    {!modoPublico && (
                      <td className="py-2 px-1">
                        <input
                          type="checkbox"
                          checked={selecionadosLote.has(insc.id)}
                          onChange={() => toggleSelecionadoLote(insc.id)}
                          className="accent-error w-3.5 h-3.5"
                        />
                      </td>
                    )}
                    <td className="py-2 px-1 text-gray-400">{i + 1}</td>
                    <td className="py-2 px-1 font-medium text-on-surface whitespace-nowrap">{insc.nome_completo}</td>
                    <td className="py-2 px-1 text-gray-500 font-mono">{insc.turma_id}</td>
                    <td className="py-2 px-1 text-gray-500">{insc.numero_chamada}</td>
                    <td className="py-2 px-1 text-gray-500">#{insc.numero_camisa}</td>
                    <td className="py-2 px-1 text-gray-500 whitespace-nowrap">{insc.nome_time}</td>
                    {!modoPublico && (
                      <td className="py-2 px-1">
                        <div className="flex items-center justify-end gap-2">
                          <button onClick={() => iniciarEdicao(insc)} title="Editar" className="text-gray-400 hover:text-primary">
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => excluir(insc)}
                            disabled={excluindoId === insc.id}
                            title="Excluir"
                            className={cn("text-gray-400 hover:text-error", excluindoId === insc.id && "opacity-40")}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
