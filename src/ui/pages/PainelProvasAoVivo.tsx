import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../store';
import { supabase } from '../../data/supabase';
import { Radio, RefreshCw, Search, Printer, CheckCircle2, ArrowDownUp, Loader2, Clock } from 'lucide-react';
import { cn } from '../AppLayout';
import { type Bimestre, type AlunoFrequencia, bimestreAtual } from '../../domain/useRelatorioFrequencia';
import { useContextoPendentesProva, usePendentesProva, chaveTurma, normNome, TURMAS_PADRAO } from '../../domain/usePendentesProva';
import { dataDoServidor, formatarDataAcre, formatarHoraAcre } from '../../domain/atrasoProva';

// Painel ao vivo das provas: junta todas as turmas numa tela só. A regra de
// quem é pendente/concluído vem do MESMO hook usado por "Alunos para a Prova"
// (usePendentesProva) — por isso "Restam para prova impressa" bate com o Word
// que aquela tela exporta (lista "só pendentes") no mesmo instante.

const BIMESTRES: Bimestre[] = [1, 2, 3, 4];
const ANOS = ['6', '7', '8', '9'];
const POLL_MS = 45_000;

type FezAluno = AlunoFrequencia & { nota: number | null; enviado_em?: string | null; impressa?: boolean };
type ResultadoTurma = { loading: boolean; farao: AlunoFrequencia[]; fizeram: FezAluno[]; comNota: FezAluno[]; aee: Set<string> };
type Linha = {
  id: string; turma: string; numero: number | null; nome: string; aee: boolean;
  fez: boolean; outraNota: boolean; impressa: boolean; nota: number | null; enviadoEm: string | null;
};
type StatusFiltro = 'todos' | 'pendentes' | 'fizeram';
type Ordem = 'nome' | 'turma' | 'status' | 'nota' | 'hora';

function Coletor({ turmaId, bimestre, contexto, onResultado }: {
  turmaId: string; bimestre: Bimestre; contexto: ReturnType<typeof useContextoPendentesProva>;
  onResultado: (turma: string, r: ResultadoTurma) => void;
}) {
  const { loading, farao, comNota, fizeramOnline, isAEE, origens } = usePendentesProva(turmaId, bimestre, contexto);
  // A chave inclui nota e horário: um reenvio com nota maior também precisa atualizar a tela.
  const chave = `${loading}|${farao.map(a => a.id).join(',')}|${fizeramOnline.map(a => `${a.id}:${a.nota}:${a.enviado_em ?? ''}`).join(',')}|${comNota.map(a => `${a.id}:${a.nota}`).join(',')}`;
  useEffect(() => {
    const aee = new Set<string>([...farao, ...comNota, ...fizeramOnline].filter(a => isAEE(a)).map(a => a.id));
    onResultado(turmaId, { loading, farao, fizeram: fizeramOnline.map(a => ({ ...a, impressa: !origens.get(a.id)?.has('online') })) as FezAluno[], comNota, aee });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave, turmaId]);
  return null;
}

const fmtNota = (n: number | null) => (n == null ? '—' : n.toFixed(1).replace('.', ','));
// `enviado_em` vem do banco em UTC sem o "Z": interpreta como UTC e mostra
// sempre no horário do Acre, seja qual for o fuso do aparelho.
const fmtHora = (iso: string | null) => {
  if (!iso) return '—';
  const d = dataDoServidor(iso);
  if (isNaN(d.getTime())) return '—';
  const mesmoDia = formatarDataAcre(d) === formatarDataAcre(new Date());
  const hm = formatarHoraAcre(d);
  return mesmoDia ? `hoje ${hm}` : `${formatarDataAcre(d).slice(0, 5)} ${hm}`;
};
const nomeTurma = (t: string) => t;
// Fora da lista de pendentes: fez a prova ou já tem nota no Diário.
const resolvido = (l: Linha) => l.fez || l.outraNota;

export function PainelProvasAoVivo() {
  const { classRooms } = useStore();
  const contexto = useContextoPendentesProva();
  const { recarregarEnvios } = contexto;

  const turmas = useMemo(
    // Só as 18 turmas do professor (fora 6ºA–E e 7ºA, que não são dele).
    () => Array.from(new Set<string>(classRooms.map((cr: any) => cr.name as string)))
      .filter(n => TURMAS_PADRAO.includes(chaveTurma(n))).sort(
      (a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }),
    ),
    [classRooms],
  );

  const [bimestre, setBimestre] = useState<Bimestre>(() => bimestreAtual());
  const [resultados, setResultados] = useState<Record<string, ResultadoTurma>>({});
  const [ano, setAno] = useState<string>('todos');
  const [turma, setTurma] = useState<string>('todas');
  const [busca, setBusca] = useState('');
  const [status, setStatus] = useState<StatusFiltro>('todos');
  const [ordem, setOrdem] = useState<Ordem>('status');
  const [desc, setDesc] = useState(false);

  const onResultado = useCallback((t: string, r: ResultadoTurma) => {
    setResultados(prev => ({ ...prev, [t]: r }));
  }, []);
  const trocarBimestre = (b: Bimestre) => { setResultados({}); setBimestre(b); };

  // ── Tempo real ─────────────────────────────────────────────────────────
  const [conexao, setConexao] = useState<'conectando' | 'ao-vivo' | 'sem-conexao'>('conectando');
  const [atualizando, setAtualizando] = useState(false);
  const [ultimaAtualizacao, setUltimaAtualizacao] = useState<Date | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const atualizar = useCallback(async () => {
    setAtualizando(true);
    try { await recarregarEnvios(); setUltimaAtualizacao(new Date()); }
    finally { setAtualizando(false); }
  }, [recarregarEnvios]);

  useEffect(() => {
    // Vários eventos juntos (turma inteira enviando) viram uma única recarga.
    const agendar = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => { atualizar(); }, 400);
    };
    const canal = supabase
      .channel(`painel-provas-${bimestre}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'respostas' }, agendar)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'respostas' }, agendar)
      .subscribe((s: string) => {
        if (s === 'SUBSCRIBED') setConexao('ao-vivo');
        else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT' || s === 'CLOSED') setConexao('sem-conexao');
      });
    // Rede de segurança: se o Realtime não estiver ligado na tabela, a lista
    // ainda se atualiza sozinha a cada 45 s (só com a aba visível).
    const poll = setInterval(() => { if (document.visibilityState === 'visible') atualizar(); }, POLL_MS);
    const aoVoltar = () => { if (document.visibilityState === 'visible') atualizar(); };
    document.addEventListener('visibilitychange', aoVoltar);
    return () => {
      if (timer.current) clearTimeout(timer.current);
      clearInterval(poll);
      document.removeEventListener('visibilitychange', aoVoltar);
      supabase.removeChannel(canal);
    };
  }, [bimestre, atualizar]);

  // ── Dados consolidados ────────────────────────────────────────────────
  const carregando = turmas.length === 0 || turmas.some(t => !resultados[t] || resultados[t].loading);

  const linhas = useMemo<Linha[]>(() => turmas.flatMap(t => {
    const r = resultados[t];
    if (!r) return [];
    const pend = r.farao.map(a => ({
      id: a.id, turma: t, numero: a.numero_chamada != null ? Number(a.numero_chamada) : null, nome: a.nome,
      aee: r.aee.has(a.id), fez: false, outraNota: false, impressa: false, nota: null, enviadoEm: null,
    }));
    const tem = r.comNota.map(a => ({
      id: a.id, turma: t, numero: a.numero_chamada != null ? Number(a.numero_chamada) : null, nome: a.nome,
      aee: r.aee.has(a.id), fez: false, outraNota: true, impressa: false, nota: a.nota, enviadoEm: null,
    }));
    const fez = r.fizeram.map(a => ({
      id: a.id, turma: t, numero: a.numero_chamada != null ? Number(a.numero_chamada) : null, nome: a.nome,
      aee: r.aee.has(a.id), fez: true, outraNota: false, impressa: !!a.impressa, nota: a.nota, enviadoEm: a.enviado_em ?? null,
    }));
    return [...pend, ...tem, ...fez];
  }), [turmas, resultados]);

  const turmasDoAno = useMemo(() => ano === 'todos' ? turmas : turmas.filter(t => chaveTurma(t).startsWith(ano)), [turmas, ano]);

  const noEscopo = useMemo(() => linhas.filter(l =>
    (turma !== 'todas' ? l.turma === turma : ano === 'todos' || chaveTurma(l.turma).startsWith(ano))), [linhas, turma, ano]);

  const total = noEscopo.length;
  const fizeram = noEscopo.filter(resolvido).length;
  const restam = total - fizeram;
  const pct = total === 0 ? 0 : Math.round((fizeram / total) * 100);
  const escopo = turma !== 'todas' ? nomeTurma(turma) : ano !== 'todos' ? `${ano}º ano` : 'todas as turmas';

  const visiveis = useMemo(() => {
    const q = normNome(busca);
    const lista = noEscopo.filter(l =>
      (status === 'todos' || (status === 'pendentes' ? !resolvido(l) : resolvido(l))) && (!q || normNome(l.nome).includes(q)));
    const dir = desc ? -1 : 1;
    const cmpNome = (a: Linha, b: Linha) => a.nome.localeCompare(b.nome, 'pt-BR');
    const cmpTurma = (a: Linha, b: Linha) => a.turma.localeCompare(b.turma, 'pt-BR', { numeric: true }) || (a.numero ?? 999) - (b.numero ?? 999);
    return [...lista].sort((a, b) => {
      let c = 0;
      if (ordem === 'nome') c = cmpNome(a, b);
      else if (ordem === 'turma') c = cmpTurma(a, b);
      else if (ordem === 'status') c = (Number(resolvido(a)) - Number(resolvido(b))) || cmpTurma(a, b);
      else if (ordem === 'nota') c = ((a.nota ?? -1) - (b.nota ?? -1)) || cmpNome(a, b);
      else c = (a.enviadoEm ?? '').localeCompare(b.enviadoEm ?? '') || cmpNome(a, b);
      return c * dir;
    });
  }, [noEscopo, busca, status, ordem, desc]);

  const ultimos = useMemo(() => linhas
    .filter(l => l.fez && !l.impressa && l.enviadoEm)
    .sort((a, b) => (b.enviadoEm! > a.enviadoEm! ? 1 : -1))
    .slice(0, 8), [linhas]);

  const trocarOrdem = (o: Ordem) => {
    if (o === ordem) setDesc(d => !d); else { setOrdem(o); setDesc(o === 'nota' || o === 'hora'); }
  };

  const chip = (ativo: boolean) => cn(
    'px-3 min-h-9 rounded-xl text-sm font-bold border transition-all active:scale-95',
    ativo ? 'bg-primary text-on-primary border-primary shadow-sm' : 'bg-surface-container text-on-surface border-outline-variant hover:bg-surface-container-highest',
  );

  return (
    <div className="flex flex-col gap-5 font-sans animate-in fade-in pb-32 pt-4">
      {turmas.map(t => (
        <Coletor key={`${t}-${bimestre}`} turmaId={t} bimestre={bimestre} contexto={contexto} onResultado={onResultado} />
      ))}

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 className="text-2xl font-bold tracking-tight text-on-surface flex items-center gap-2">
          <Radio className="w-6 h-6 text-primary" />
          Painel ao Vivo — Provas
        </h2>
        <div className="flex items-center gap-2">
          <span
            className={cn('inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1.5 rounded-full border',
              conexao === 'ao-vivo' ? 'bg-green-50 text-green-800 border-green-200' : 'bg-surface-container text-on-surface-variant border-outline-variant')}
            title={conexao === 'ao-vivo' ? 'Recebendo envios em tempo real' : 'Sem tempo real: a lista se atualiza sozinha a cada 45 segundos'}
          >
            <span className={cn('w-2 h-2 rounded-full', conexao === 'ao-vivo' ? 'bg-green-600 animate-pulse' : 'bg-outline')} />
            {conexao === 'ao-vivo' ? 'Ao vivo' : conexao === 'conectando' ? 'Conectando…' : 'Atualiza a cada 45 s'}
          </span>
          <button type="button" onClick={atualizar} disabled={atualizando}
            className="inline-flex items-center gap-1.5 min-h-9 px-3 rounded-xl text-sm font-bold bg-surface-container text-on-surface border border-outline-variant active:scale-95 transition-all disabled:opacity-50">
            <RefreshCw className={cn('w-4 h-4', atualizando && 'animate-spin')} />
            Atualizar
          </button>
        </div>
      </div>

      {/* Resumo: uma faixa só, com a barra de progresso mostrando o que já saiu do papel */}
      <section aria-label="Resumo" className="bg-surface rounded-3xl border border-outline-variant shadow-sm p-5 flex flex-col gap-4">
        <div className="grid grid-cols-3 gap-3 text-center sm:text-left">
          <div>
            <p className="text-2xl sm:text-3xl font-black text-on-surface tabular-nums">{carregando && total === 0 ? '…' : total}</p>
            <p className="text-xs font-semibold text-on-surface-variant leading-tight">Alunos para a prova</p>
          </div>
          <div>
            <p className="text-2xl sm:text-3xl font-black text-green-700 tabular-nums whitespace-nowrap">{fizeram}<span className="text-sm font-bold text-green-700"> {pct}%</span></p>
            <p className="text-xs font-semibold text-on-surface-variant leading-tight">Fizeram ou têm nota</p>
          </div>
          <div>
            <p className="text-2xl sm:text-3xl font-black text-amber-700 tabular-nums">{restam}</p>
            <p className="text-xs font-semibold text-on-surface-variant leading-tight">Restam na prova impressa</p>
          </div>
        </div>
        <div className="h-2.5 rounded-full bg-amber-100 overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Concluídos">
          <div className="h-full bg-green-600 rounded-full transition-[width] duration-700 ease-out" style={{ width: `${pct}%` }} />
        </div>
        <p className="text-[11px] text-on-surface-variant flex items-center gap-1.5 flex-wrap">
          {carregando ? <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" /> : null}
          {escopo === 'todas as turmas' ? 'Bate com o Word “só pendentes” de Alunos para a Prova.' : `Recorte: ${escopo}. Escolha “Todas” para bater com o Word “só pendentes”.`}
          {' '}Quem já tem nota no Diário não fica pendente.
          {ultimaAtualizacao ? ` Atualizado às ${formatarHoraAcre(ultimaAtualizacao)}.` : ''}
        </p>
      </section>

      {/* Filtros */}
      <section aria-label="Filtros" className="bg-surface rounded-3xl border border-outline-variant shadow-sm p-5 flex flex-col gap-4">
        <div>
          <p className="text-xs font-semibold text-on-surface-variant mb-1.5">Bimestre</p>
          <div className="grid grid-cols-4 gap-2">
            {BIMESTRES.map(b => (
              <button key={b} type="button" onClick={() => trocarBimestre(b)} aria-pressed={bimestre === b} className={chip(bimestre === b)}>{b}º Bim</button>
            ))}
          </div>
        </div>
        <div>
          <p className="text-xs font-semibold text-on-surface-variant mb-1.5">Ano e turma</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={ano === 'todos' && turma === 'todas'} onClick={() => { setAno('todos'); setTurma('todas'); }} className={chip(ano === 'todos' && turma === 'todas')}>Todas</button>
            {ANOS.map(a => (
              <button key={a} type="button" aria-pressed={ano === a && turma === 'todas'} onClick={() => { setAno(a); setTurma('todas'); }} className={chip(ano === a && turma === 'todas')}>{a}º ano</button>
            ))}
          </div>
          {ano !== 'todos' ? (
            <div className="flex flex-wrap gap-2 mt-2">
              {turmasDoAno.map(t => (
                <button key={t} type="button" aria-pressed={turma === t} onClick={() => setTurma(turma === t ? 'todas' : t)} className={chip(turma === t)}>{t}</button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="relative block">
            <span className="sr-only">Buscar aluno</span>
            <Search className="w-4 h-4 text-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar aluno pelo nome"
              className="w-full min-h-11 bg-surface-container border border-outline-variant rounded-xl pl-9 pr-3 text-sm font-medium text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary" />
          </label>
          <div className="grid grid-cols-3 gap-2" role="group" aria-label="Situação">
            {([['todos', 'Todos'], ['pendentes', 'Pendentes'], ['fizeram', 'Com nota']] as [StatusFiltro, string][]).map(([v, l]) => (
              <button key={v} type="button" aria-pressed={status === v} onClick={() => setStatus(v)} className={cn(chip(status === v), 'min-h-11')}>{l}</button>
            ))}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_20rem] gap-5 items-start">
        {/* Feed: no celular fica antes da lista, pra ver o que acabou de chegar */}
        <aside aria-label="Últimas provas recebidas" className="lg:order-2 lg:sticky lg:top-4 bg-surface rounded-3xl border border-outline-variant shadow-sm overflow-hidden">
          <h3 className="px-4 py-3 border-b border-outline-variant text-sm font-bold text-on-surface flex items-center gap-2">
            <Clock className="w-4 h-4 text-primary" /> Últimas provas recebidas
          </h3>
          {ultimos.length === 0 ? (
            <p className="px-4 py-6 text-sm text-on-surface-variant text-center">Nenhum envio online neste bimestre ainda.</p>
          ) : (
            <ul className="divide-y divide-outline-variant">
              {ultimos.map(l => (
                <li key={`${l.turma}-${l.id}`} className="px-4 py-2.5 flex items-center justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-on-surface truncate">{l.nome}</span>
                    <span className="block text-xs text-on-surface-variant">{l.turma} · {fmtHora(l.enviadoEm)}</span>
                  </span>
                  <span className="text-base font-black text-green-700 tabular-nums shrink-0">{fmtNota(l.nota)}</span>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <section aria-label="Alunos" className="@container lg:order-1 bg-surface rounded-3xl border border-outline-variant shadow-sm overflow-hidden min-w-0">
          <div className="px-4 py-3 border-b border-outline-variant flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-sm font-bold text-on-surface">
              {visiveis.length} aluno{visiveis.length === 1 ? '' : 's'}
              <span className="font-medium text-on-surface-variant"> · {escopo}</span>
            </h3>
            <div className="flex items-center gap-1 flex-wrap" role="group" aria-label="Ordenar por">
              <ArrowDownUp className="w-3.5 h-3.5 text-on-surface-variant" />
              {([['status', 'Situação'], ['nome', 'Nome'], ['turma', 'Turma'], ['nota', 'Nota'], ['hora', 'Horário']] as [Ordem, string][]).map(([o, l]) => (
                <button key={o} type="button" onClick={() => trocarOrdem(o)} aria-pressed={ordem === o}
                  className={cn('px-2 min-h-8 rounded-lg text-xs font-bold transition-all', ordem === o ? 'bg-primary-container text-on-primary-container' : 'text-on-surface-variant hover:bg-surface-container')}>
                  {l}{ordem === o ? (desc ? ' ↓' : ' ↑') : ''}
                </button>
              ))}
            </div>
          </div>
          {carregando && linhas.length === 0 ? (
            <div className="flex items-center justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-primary" /></div>
          ) : visiveis.length === 0 ? (
            <p className="px-4 py-10 text-sm text-on-surface-variant text-center">
              {total === 0 ? 'Nenhum aluno elegível para a prova neste recorte.' : 'Nenhum aluno com esses filtros.'}
            </p>
          ) : (
            <ul className="divide-y divide-outline-variant">
              {visiveis.map(l => (
                <li key={`${l.turma}-${l.id}`} className="px-4 py-2.5 grid grid-cols-[1fr_auto] @xl:grid-cols-[3rem_1fr_10rem_3.5rem_7rem] items-center gap-x-3 gap-y-0.5">
                  <span className="hidden @xl:block text-xs font-bold text-on-surface-variant">{l.turma}</span>
                  <span className="min-w-0 flex items-center gap-2">
                    {l.numero ? <span className="hidden @xl:block font-mono text-xs text-on-surface-variant w-5 text-right shrink-0">{l.numero}</span> : null}
                    <span className="text-sm font-semibold text-on-surface truncate">{l.nome}</span>
                    {l.aee ? <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200 shrink-0">AEE</span> : null}
                  </span>
                  <span className={cn('justify-self-end @xl:justify-self-start inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-full border whitespace-nowrap',
                    resolvido(l) ? 'bg-green-50 text-green-800 border-green-200' : 'bg-amber-50 text-amber-800 border-amber-300')}>
                    {resolvido(l) ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Printer className="w-3.5 h-3.5" />}
                    {l.outraNota ? 'Tem nota' : l.fez ? (<>Fez<span className="hidden @xl:inline">{l.impressa ? ' (impressa)' : ' online'}</span></>) : (<>Pendente<span className="hidden @xl:inline"> · impressa</span></>)}
                  </span>
                  <span className="hidden @xl:block text-sm font-black tabular-nums text-on-surface text-right">{resolvido(l) ? fmtNota(l.nota) : ''}</span>
                  <span className="hidden @xl:block text-xs text-on-surface-variant text-right">{l.fez ? fmtHora(l.enviadoEm) : ''}</span>
                  <span className="@xl:hidden col-span-2 flex items-center justify-between text-xs text-on-surface-variant">
                    <span>{l.turma}{l.numero ? ` · nº ${l.numero}` : ''}</span>
                    {resolvido(l) ? <span><b className="text-on-surface tabular-nums">{fmtNota(l.nota)}</b>{l.enviadoEm ? ` · ${fmtHora(l.enviadoEm)}` : ''}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
