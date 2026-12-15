import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Loader2, Trophy, RefreshCw, FileDown } from 'lucide-react';
import { cn } from '../../AppLayout';
import {
  buscarCampeonato, criarCampeonato, atualizarCampeonato, excluirCampeonato,
  buscarJogos, criarJogos, salvarResultadoJogo, atualizarJogo, buscarCampeonatosComJogos,
  type CampeonatoInterclasses, type JogoInterclasses,
} from '../../../data/supabase';
import {
  modalidadeConfig, turnoDoTime, agruparPorTime, ANOS_ESCOLARES, CATEGORIA_GERAL, anoDoTime, GENEROS_CAMPEONATO, chaveCampeonato, generoDoTime, type GeneroCampeonato, mensagemMinimoNaoAtingido,
  type Modalidade, type InscricaoInterclasses, type EquipeInterclasses,
} from '../../../domain/interclasses';
import {
  ADAPTERS, REGRAS_PADRAO, FORMATOS, ordenarCruzandoTurnos, resultadoWO, gerarJogosIniciais, aplicarResultado, aplicarResultadoDuplo, aplicarResultadoMelhorDe3, calcSt, genElim, genSwiss, contarDerrotas, empatadosNoTopo,
  type Jogo, type Resultado, type Standing, type ResultadoAdapter,
} from '../../../domain/interclassesCampeonato';

import { FinaisCampeoes, FINAIS } from './FinaisCampeoes';
import { SumulaVirtual } from './SumulaVirtual';
import { ErroSumula } from './ErroSumula';
import { CANAL_SUMULA, urlSumulaJanela, type MsgSumula } from './comunicacaoSumula';
import { baixarConfrontosWord, type BlocoConfrontoWord } from './exportarConfrontosWord';
import { lerSumulasRemotas } from '../../../data/filaSumula';
import type { Sumula } from '../../../domain/sumulaFutsal';
import { calcularArtilharia, calcularDisciplina, AMARELOS_PARA_SUSPENSAO_SUGERIDA } from '../../../domain/interclassesRanking';

const EDICAO = '2026';
const CATEGORIAS = [...ANOS_ESCOLARES, FINAIS];

// Cor determinística por nome de equipe — mesma equipe sempre com a mesma
// cor, sem precisar guardar isso em lugar nenhum.
const PALETA_CORES = ['#6366F1', '#22C55E', '#F59E0B', '#EF4444', '#06B6D4', '#8B5CF6', '#10B981', '#F97316', '#3B82F6', '#EC4899', '#14B8A6', '#84CC16'];
export function corDaEquipe(nome: string): string {
  let h = 0;
  for (let i = 0; i < nome.length; i++) h = (h * 31 + nome.charCodeAt(i)) >>> 0;
  return PALETA_CORES[h % PALETA_CORES.length];
}

export function linhaParaJogo(row: JogoInterclasses): Jogo {
  return {
    id: row.id, equipeA: row.equipe_a, equipeB: row.equipe_b, jogado: row.jogado,
    vencedor: row.vencedor, resultado: row.resultado as Resultado | null,
    rodada: row.rodada, fase: row.fase, grupo: row.grupo_nome,
    bracketIdx: row.bracket_idx ?? undefined, isBye: row.is_bye,
    chave: row.chave ?? undefined,
    destinoVencedor: row.destino_vencedor ?? undefined,
    destinoPerdedor: row.destino_perdedor ?? undefined,
    ladoAusenteFixo: row.lado_ausente_fixo ?? undefined,
  };
}

export function jogoParaLinha(j: Jogo): Omit<JogoInterclasses, 'id' | 'campeonato_id' | 'criado_em' | 'atualizado_em'> {
  return {
    equipe_a: j.equipeA, equipe_b: j.equipeB, grupo_nome: j.grupo, fase: j.fase, rodada: j.rodada,
    bracket_idx: j.bracketIdx ?? null, is_bye: !!j.isBye, jogado: j.jogado, vencedor: j.vencedor,
    resultado: j.resultado,
    chave: j.chave ?? null,
    // destino_vencedor/destino_perdedor ainda apontam pro id PROVISÓRIO do
    // jogo (gerado em memória, antes de existir no banco) — precisam ser
    // reescritos com os ids de verdade depois do insert, ver iniciarCampeonato.
    destino_vencedor: j.destinoVencedor ?? null,
    destino_perdedor: j.destinoPerdedor ?? null,
    lado_ausente_fixo: j.ladoAusenteFixo ?? null,
  };
}

export const FASES_LIGA = new Set(['league', 'group', 'swiss']);

interface Props {
  modalidade: Modalidade;
  inscricoes: InscricaoInterclasses[];
}

export function Confrontos({ modalidade, inscricoes }: Props) {
  const [categoriaSel, setCategoriaSel] = useState<string>(ANOS_ESCOLARES[0]);
  // Queimada mistura anos no mesmo time (ex.: 7º e 9º): um campeonato só por gênero.
  const ehQueimada = modalidade === 'queimada';
  const categoriaAtiva = ehQueimada ? CATEGORIA_GERAL : categoriaSel;
  const [generoAtivo, setGeneroAtivo] = useState<GeneroCampeonato>('M');
  const chaveCamp = chaveCampeonato(categoriaAtiva, generoAtivo);
  const [campeonato, setCampeonato] = useState<CampeonatoInterclasses | null>(null);
  const [jogos, setJogos] = useState<Jogo[]>([]);
  const [loading, setLoading] = useState(true);
  const [criandoCampeonato, setCriandoCampeonato] = useState(false);
  const [aba, setAba] = useState<'jogos' | 'classificacao' | 'grupos' | 'chave' | 'ranking'>('jogos');
  const [jogoSumula, setJogoSumula] = useState<Jogo | null>(null);
  // Súmula virtual (gols/faltas/cartões por toque) só no futsal por enquanto.
  const abrirSumula = modalidade === 'futsal' ? setJogoSumula : undefined;
  // Mesma súmula, mas numa janela própria (dá para ter uma por jogo, lado a lado).
  const abrirSumulaJanela = modalidade === 'futsal'
    ? (j: Jogo) => { window.open(urlSumulaJanela(j.id), `sumula-${j.id}`, 'popup=yes,width=480,height=880'); }
    : undefined;

  const adapter = ADAPTERS[modalidade];
  const regras = REGRAS_PADRAO[modalidade];

  // Chave isolada por ano: só entram times do ano escolhido (e do gênero
  // escolhido) — o mata-mata duplo gera W e L só com esses times.
  const equipes = useMemo(
    () => agruparPorTime(inscricoes).filter(e => (ehQueimada || anoDoTime(e.alunos) === categoriaAtiva) && generoDoTime(e.alunos) === generoAtivo),
    [inscricoes, categoriaAtiva, generoAtivo, ehQueimada]
  );
  const equipesProntas = useMemo(() => equipes.filter(e => e.completo).map(e => e.nomeTime), [equipes]);

  const carregar = useCallback(async () => {
    setLoading(true);
    try {
      const camp = await buscarCampeonato(EDICAO, modalidade, chaveCamp);
      setCampeonato(camp);
      if (camp) {
        const rows = await buscarJogos(camp.id);
        setJogos(rows.map(linhaParaJogo));
      } else {
        setJogos([]);
      }
    } catch (e) {
      console.error('Erro ao carregar campeonato:', e);
    } finally {
      setLoading(false);
    }
  }, [modalidade, chaveCamp]);

  useEffect(() => { carregar(); }, [carregar]);
  useEffect(() => { setAba('jogos'); }, [chaveCamp]);

  const equipesDoCampeonato = useMemo(() => {
    const nomes = new Set<string>();
    jogos.forEach(j => { if (j.equipeA) nomes.add(j.equipeA); if (j.equipeB) nomes.add(j.equipeB); });
    return Array.from(nomes);
  }, [jogos]);

  // .docx com TODOS os campeonatos da modalidade (cada ano × gênero), jogo a
  // jogo, na ordem da chave — imprimir a tela traria abas e botões junto.
  async function baixarWord() {
    const dados = await buscarCampeonatosComJogos(EDICAO, modalidade);
    const ordemChave = (c: string | null) => (c === 'L' ? 1 : c === 'GF' ? 2 : 0);
    const anoIdx = (cat: string) => ANOS_ESCOLARES.findIndex(a => cat.startsWith(a));
    const blocos: BlocoConfrontoWord[] = dados
      .filter(d => d.jogos.length > 0)
      .sort((a, b) => anoIdx(a.campeonato.categoria) - anoIdx(b.campeonato.categoria)
        || (a.campeonato.categoria.includes('Feminino') ? 1 : 0) - (b.campeonato.categoria.includes('Feminino') ? 1 : 0))
      .map(({ campeonato, jogos: rows }) => {
        const times = new Set<string>();
        rows.forEach(j => { if (j.equipe_a) times.add(j.equipe_a); if (j.equipe_b) times.add(j.equipe_b); });
        const formato = FORMATOS.find(f => f.id === campeonato.formato)?.nome ?? campeonato.formato;
        const linhas = [...rows]
          .sort((x, y) => ordemChave(x.chave) - ordemChave(y.chave) || x.rodada - y.rodada || (x.bracket_idx ?? 0) - (y.bracket_idx ?? 0))
          .map(j => {
            const bye = j.is_bye;
            return {
              fase: j.grupo_nome ? `Grupo ${j.grupo_nome} · ${j.fase}` : j.fase,
              jogo: bye ? `${j.equipe_a ?? j.equipe_b ?? 'a definir'} avança (bye)` : `${j.equipe_a ?? 'a definir'}  ×  ${j.equipe_b ?? 'a definir'}`,
              resultado: bye ? 'bye' : j.jogado && j.resultado ? adapter.formatarPlacar(j.resultado as unknown as Resultado) : 'pendente',
              jogado: j.jogado && !bye,
              aDefinir: !bye && !j.equipe_a && !j.equipe_b,
            };
          });
        return {
          titulo: campeonato.categoria,
          detalhe: `${formato} · ${times.size} equipe${times.size !== 1 ? 's' : ''}`,
          campeao: campeonato.campeao,
          linhas,
        };
      });
    if (blocos.length === 0) { alert('Nenhum campeonato iniciado ainda para gerar o Word.'); return; }
    const mod = modalidadeConfig(modalidade);
    await baixarConfrontosWord({
      titulo: `Confrontos do ${mod.label} · Interclasses IOP ${EDICAO}`,
      nomeArquivo: `Confrontos-${mod.label}-Interclasses-${EDICAO}`,
      blocos,
    });
  }

  async function iniciarCampeonato(formato: string) {
    if (criandoCampeonato) return; // trava contra duplo clique
    setCriandoCampeonato(true);
    try {
      const camp = await criarCampeonato({ edicao: EDICAO, modalidade, categoria: chaveCamp, formato });
      // Mata-mata: os primeiros confrontos cruzam manhã × tarde (turno pelas turmas do time).
      const turnoPorTime = new Map(equipes.map(e => [e.nomeTime, turnoDoTime(e.alunos)]));
      const semeadura = formato === 'single_elim' || formato === 'double_elim'
        ? ordenarCruzandoTurnos(equipesProntas, nome => turnoPorTime.get(nome) ?? null)
        : equipesProntas;
      const { jogos: iniciais } = gerarJogosIniciais(semeadura, formato);
      const inseridos = await criarJogos(camp.id, iniciais.map(jogoParaLinha));

      // Mata-Mata Duplo: destinoVencedor/destinoPerdedor foram gerados
      // referenciando os ids PROVISÓRIOS dos jogos (uid() em memória, antes
      // de existir no banco) — o insert acima criou ids de verdade (na mesma
      // ordem de `iniciais`), então reescreve as referências pros ids reais.
      if (formato === 'double_elim') {
        const idReal = new Map(iniciais.map((j, i) => [j.id, inseridos[i].id]));
        for (let i = 0; i < iniciais.length; i++) {
          const original = iniciais[i];
          const patch: Partial<JogoInterclasses> = {};
          if (original.destinoVencedor) patch.destino_vencedor = { jogoId: idReal.get(original.destinoVencedor.jogoId)!, slot: original.destinoVencedor.slot };
          if (original.destinoPerdedor) patch.destino_perdedor = { jogoId: idReal.get(original.destinoPerdedor.jogoId)!, slot: original.destinoPerdedor.slot };
          if (Object.keys(patch).length > 0) await atualizarJogo(inseridos[i].id, patch);
        }
      }

      await carregar();
    } catch (e: any) {
      if (e?.code === '23505') {
        // já existe um campeonato pra essa categoria (provavelmente um duplo
        // clique criou de verdade em segundo plano) -- só recarrega em vez de
        // mostrar um erro cru de banco de dados.
        await carregar();
      } else {
        alert('Erro ao iniciar o campeonato: ' + (e?.message || 'tente novamente.'));
      }
    } finally {
      setCriandoCampeonato(false);
    }
  }

  async function excluirTudo() {
    if (!campeonato) return;
    if (!window.confirm(`Excluir este campeonato — ${chaveCamp}? Isso apaga todos os jogos e placares lançados.`)) return;
    await excluirCampeonato(campeonato.id);
    await carregar();
  }

  async function lancarPlacar(jogoId: string, resultado: Resultado) {
    const ehDuplo = campeonato!.formato === 'double_elim';
    const r = campeonato!.formato === 'best_of_3'
      ? aplicarResultadoMelhorDe3(jogos, jogoId, resultado, adapter)
      : ehDuplo
      ? aplicarResultadoDuplo(jogos, jogoId, resultado, adapter)
      : aplicarResultado(jogos, jogoId, resultado, adapter, { formato: campeonato!.formato, equipes: equipesDoCampeonato, regras });
    setJogos(r.jogos);

    const jogoAtualizado = r.jogos.find(j => j.id === jogoId)!;
    await salvarResultadoJogo(jogoId, { jogado: true, vencedor: jogoAtualizado.vencedor, resultado: jogoAtualizado.resultado as any });

    // Persiste qualquer outro jogo que mudou (avanço de vencedor/perdedor) —
    // no mata-mata simples é só o próximo confronto ganhando uma equipe; no
    // duplo pode ser até dois (chave de vencedores + de perdedores) e, quando
    // um lado é permanentemente ausente (ladoAusenteFixo), o outro jogo já
    // "se joga sozinho" em cascata (entregarECascatear) sem ninguém lançar
    // placar — precisa persistir jogado/vencedor/is_bye também, não só as equipes.
    for (const jNovo of r.jogos) {
      if (jNovo.id === jogoId) continue;
      const jAntigo = jogos.find(x => x.id === jNovo.id);
      if (!jAntigo) {
        // Jogo que não existia antes desse placar — só acontece no Mata-Mata
        // Duplo quando o time da chave de perdedores vence a Grande Final e
        // isso cria a partida de "reset" (decisão) entre os mesmos dois times.
        await criarJogos(campeonato!.id, [jogoParaLinha(jNovo)]);
        continue;
      }
      const mudouEquipes = jAntigo.equipeA !== jNovo.equipeA || jAntigo.equipeB !== jNovo.equipeB;
      const mudouResultado = jAntigo.jogado !== jNovo.jogado || jAntigo.vencedor !== jNovo.vencedor || !!jAntigo.isBye !== !!jNovo.isBye;
      if (mudouEquipes || mudouResultado) {
        await atualizarJogo(jNovo.id, {
          equipe_a: jNovo.equipeA, equipe_b: jNovo.equipeB,
          jogado: jNovo.jogado, vencedor: jNovo.vencedor, is_bye: !!jNovo.isBye,
        });
      }
    }

    if (r.campeao) {
      await atualizarCampeonato(campeonato!.id, { fase: 'finalizado', campeao: r.campeao });
      await carregar();
      return;
    }

    if (campeonato!.formato === 'round_robin') {
      const todosJogados = r.jogos.every(j => j.jogado);
      if (todosJogados) {
        const st = calcSt(equipesDoCampeonato, r.jogos, adapter, regras);
        // Só declara campeão se a 1ª posição for de um time só — com tudo
        // empatado no topo (ex.: todo jogo terminou empatado), não tem
        // critério de desempate automático aqui, então fica sem campeão até
        // o professor decidir manualmente (aviso aparece na Classificação).
        if (st.length > 0 && empatadosNoTopo(st).length === 1) {
          await atualizarCampeonato(campeonato!.id, { fase: 'finalizado', campeao: st[0].equipe });
        }
      }
    }

    if (campeonato!.formato === 'swiss') {
      const rodadaAtual = campeonato!.swiss_round;
      const jogosRodada = r.jogos.filter(j => j.rodada === rodadaAtual);
      if (jogosRodada.length > 0 && jogosRodada.every(j => j.jogado)) {
        const maxRodadas = Math.ceil(Math.log2(Math.max(2, equipesDoCampeonato.length)));
        if (rodadaAtual >= maxRodadas) {
          const st = calcSt(equipesDoCampeonato, r.jogos, adapter, regras);
          if (st.length > 0 && empatadosNoTopo(st).length === 1) {
            await atualizarCampeonato(campeonato!.id, { fase: 'finalizado', campeao: st[0].equipe });
          }
        } else {
          const novos = genSwiss(equipesDoCampeonato, r.jogos, rodadaAtual + 1, adapter, regras);
          await criarJogos(campeonato!.id, novos.map(jogoParaLinha));
          await atualizarCampeonato(campeonato!.id, { swiss_round: rodadaAtual + 1 });
        }
      }
    }

    await carregar();
  }

  // A janela da súmula pede o lançamento do placar por aqui, porque é esta tela que
  // conhece a chave inteira (avanço de vencedor/perdedor, campeão).
  const lancarRef = useRef(lancarPlacar);
  lancarRef.current = lancarPlacar;
  const jogosRef = useRef(jogos);
  jogosRef.current = jogos;
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const canal = new BroadcastChannel(CANAL_SUMULA);
    canal.onmessage = async (ev: MessageEvent<MsgSumula>) => {
      const m = ev.data;
      if (m?.tipo !== 'encerrar') return;
      const alvo = jogosRef.current.find(j => j.id === m.jogoId);
      if (!alvo) return; // outro campeonato aberto aqui: não é com esta tela
      try {
        if (alvo.jogado) throw new Error('Este jogo já tem placar lançado.');
        await lancarRef.current(m.jogoId, adapter.criarResultado(m.golsA, m.golsB));
        canal.postMessage({ tipo: 'ok', reqId: m.reqId } satisfies MsgSumula);
      } catch (e: any) {
        canal.postMessage({ tipo: 'erro', reqId: m.reqId, mensagem: String(e?.message || e) } satisfies MsgSumula);
      }
    };
    return () => canal.close();
  }, [adapter]);

  async function iniciarMataMataDosGrupos() {
    if (!campeonato || campeonato.fase !== 'groups') return;
    const grupos = Array.from(new Set(jogos.map(j => j.grupo).filter(Boolean))) as string[];
    // Classificam os 2 primeiros de cada grupo (padrão de campeonato de
    // verdade) — com 1 grupo só, os 2 primeiros já formam a final.
    const classificados = grupos.flatMap(g => calcSt(equipesDoCampeonato, jogos, adapter, regras, g).slice(0, 2).map(s => s.equipe));
    if (classificados.length < 2) { alert('Termine os jogos dos grupos antes de iniciar o mata-mata.'); return; }
    const novos = genElim(classificados, 'ko');
    await criarJogos(campeonato.id, novos.map(jogoParaLinha));
    await atualizarCampeonato(campeonato.id, { fase: 'knockout' });
    await carregar();
  }

  const jogosPendentes = jogos.filter(j => !j.jogado && !j.isBye && j.equipeA && j.equipeB);
  const jogosJogados = jogos.filter(j => j.jogado && !j.isBye && j.equipeA && j.equipeB);

  // Artilharia e disciplina (cartões): só existe súmula virtual no Futsal, e só
  // vale a pena buscar quando a pessoa abre a aba (evita ida ao banco à toa).
  const [sumulas, setSumulas] = useState<Record<string, Sumula>>({});
  const [carregandoRanking, setCarregandoRanking] = useState(false);
  const idsJogosJogados = jogosJogados.map(j => j.id).join(',');
  useEffect(() => {
    if (modalidade !== 'futsal' || aba !== 'ranking' || !idsJogosJogados) return;
    let cancelado = false;
    setCarregandoRanking(true);
    lerSumulasRemotas(idsJogosJogados.split(','))
      .then(r => { if (!cancelado) setSumulas(r); })
      .finally(() => { if (!cancelado) setCarregandoRanking(false); });
    return () => { cancelado = true; };
  }, [modalidade, aba, idsJogosJogados]);
  const jogosComSumula = useMemo(
    () => jogosJogados.map(jogo => ({ jogo, sumula: sumulas[jogo.id] ?? null })),
    [jogosJogados, sumulas]
  );
  const artilharia = useMemo(() => calcularArtilharia(jogosComSumula), [jogosComSumula]);
  const disciplina = useMemo(() => calcularDisciplina(jogosComSumula), [jogosComSumula]);
  const grupos = Array.from(new Set(jogos.map(j => j.grupo).filter(Boolean))) as string[];
  const gruposCompletos = campeonato?.formato === 'groups_ko' && campeonato.fase === 'groups' && grupos.length > 0 &&
    jogos.filter(j => j.grupo).every(j => j.jogado);
  const temChave = jogos.some(j => !FASES_LIGA.has(j.fase));
  const standings = useMemo(
    () => campeonato ? calcSt(equipesDoCampeonato, jogos, adapter, regras) : [],
    [campeonato, equipesDoCampeonato, jogos, adapter, regras]
  );

  // Com um único grupo, a aba "Grupos" e a etiqueta "Grupo A" nos cards não
  // agregam nada (não existe "Grupo B" pra comparar) — a Classificação geral
  // já mostra a mesma coisa.
  const temMaisDeUmGrupo = grupos.length > 1;

  const tabs = useMemo(() => {
    const t: { id: typeof aba; label: string }[] = [{ id: 'jogos', label: 'Jogos' }, { id: 'classificacao', label: 'Classificação' }];
    if (campeonato?.formato === 'groups_ko' && temMaisDeUmGrupo) t.push({ id: 'grupos', label: 'Grupos' });
    if (temChave) t.push({ id: 'chave', label: 'Chave' });
    if (modalidade === 'futsal' && jogosJogados.length > 0) t.push({ id: 'ranking', label: 'Artilharia e cartões' });
    return t;
  }, [campeonato, temChave, temMaisDeUmGrupo, modalidade, jogosJogados.length]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-1.5">
        {GENEROS_CAMPEONATO.map(g => (
          <button
            key={g.id}
            onClick={() => setGeneroAtivo(g.id)}
            className={cn('flex-1 py-2 rounded-xl text-xs font-bold transition-all', generoAtivo === g.id ? 'bg-secondary text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200')}
          >
            {g.label}
          </button>
        ))}
      </div>
      {ehQueimada ? (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 text-xs text-amber-800">
          🔥 Queimada: times de qualquer ano se enfrentam — um campeonato por gênero (sem separar por ano).
        </div>
      ) : (
        <div className="flex gap-1.5">
          {CATEGORIAS.map(c => (
            <button
              key={c}
              onClick={() => setCategoriaSel(c)}
              className={cn('flex-1 py-2 rounded-xl text-xs font-bold transition-all', categoriaAtiva === c ? 'bg-primary text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200')}
            >
              {c}
            </button>
          ))}
        </div>
      )}

      <button onClick={baixarWord} className="self-end flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-primary text-white hover:opacity-90">
        <FileDown className="w-4 h-4" /> Baixar Word (todos os confrontos)
      </button>

      {categoriaAtiva === FINAIS ? (
        <FinaisCampeoes modalidade={modalidade} genero={generoAtivo} />
      ) : loading ? (
        <div className="flex gap-2 items-center justify-center py-10 text-gray-500 text-sm">
          <Loader2 className="w-4 h-4 animate-spin" /> Carregando...
        </div>
      ) : !campeonato ? (
        <SetupCampeonato equipesProntas={equipesProntas} equipesIncompletas={equipes.filter(e => !e.completo)} onIniciar={iniciarCampeonato} criando={criandoCampeonato} />
      ) : (
        <div className="flex flex-col gap-4">
          {campeonato.campeao && (
            <div className="bg-gradient-to-br from-yellow-50 to-white rounded-2xl border border-yellow-200 shadow-sm p-6 text-center">
              <Trophy className="w-12 h-12 text-yellow-500 mx-auto mb-2" />
              <div className="text-[11px] font-bold text-gray-400 uppercase tracking-widest">Campeão — {chaveCamp}</div>
              <div className="text-2xl font-bold text-on-surface mt-1 flex items-center justify-center gap-2">
                <span className="w-3 h-3 rounded-full flex-shrink-0" style={{ background: corDaEquipe(campeonato.campeao) }} />
                {campeonato.campeao}
              </div>
            </div>
          )}
          {!campeonato.campeao && campeonato.formato === 'round_robin' && jogos.length > 0 && jogos.every(j => j.jogado) && empatadosNoTopo(standings).length > 1 && (
            <div className="bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 text-amber-700 text-xs font-medium">
              ⚠️ Empate na liderança entre {empatadosNoTopo(standings).map(s => s.equipe).join(', ')} — Pontos Corridos não tem desempate automático. Decidam manualmente (jogo extra, sorteio, critério combinado); o app não elege um campeão sozinho nesse caso.
            </div>
          )}
          <div className="flex gap-1 bg-gray-100 p-1 rounded-xl">
            {tabs.map(t => (
              <button
                key={t.id}
                onClick={() => setAba(t.id)}
                className={cn('flex-1 py-2 rounded-lg text-xs font-bold transition-all', aba === t.id ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500')}
              >
                {t.label}
              </button>
            ))}
          </div>
          <button onClick={excluirTudo} className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl border border-error/30 text-error text-xs font-bold hover:bg-error/5 transition-colors">
            <RefreshCw className="w-3.5 h-3.5" /> Excluir este campeonato e recomeçar
          </button>

          {aba === 'jogos' && (
            <div className="flex flex-col gap-4">
              {campeonato.formato === 'double_elim' && <SituacaoEquipesDuplo equipes={equipesDoCampeonato} jogos={jogos} />}
              {gruposCompletos && (
                <button onClick={iniciarMataMataDosGrupos} className="w-full py-3 rounded-xl bg-primary text-white text-sm font-bold hover:bg-primary-dark transition-colors">
                  🏆 Iniciar mata-mata (classificados dos grupos)
                </button>
              )}
              <ListaJogos titulo={`Pendentes (${jogosPendentes.length})`} jogos={jogosPendentes} adapter={adapter} onLancar={lancarPlacar} onSumula={abrirSumula} onSumulaJanela={abrirSumulaJanela} mostrarGrupo={temMaisDeUmGrupo} />
              <ListaJogos titulo={`Realizados (${jogosJogados.length})`} jogos={jogosJogados} adapter={adapter} onLancar={lancarPlacar} onSumula={abrirSumula} onSumulaJanela={abrirSumulaJanela} mostrarGrupo={temMaisDeUmGrupo} />
              {jogos.length === 0 && <div className="text-center text-gray-400 text-sm py-8">Nenhum jogo gerado.</div>}
            </div>
          )}

          {aba === 'classificacao' && <Classificacao standings={standings} adapter={adapter} jogos={jogos} />}

          {aba === 'grupos' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {grupos.map(g => (
                <div key={g} className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                  <div className="px-4 py-2.5 bg-gray-50 border-b border-gray-100 text-sm font-bold text-gray-700">Grupo {g}</div>
                  <Classificacao standings={calcSt(equipesDoCampeonato, jogos, adapter, regras, g)} adapter={adapter} jogos={jogos} compacto destacarTopN={1} />
                </div>
              ))}
            </div>
          )}

          {aba === 'chave' && <Chave jogos={jogos} adapter={adapter} onLancar={lancarPlacar} onSumula={abrirSumula} onSumulaJanela={abrirSumulaJanela} />}

          {aba === 'ranking' && (
            <RankingArtilhariaDisciplina
              carregando={carregandoRanking}
              totalJogosComSumula={jogosComSumula.filter(j => j.sumula).length}
              totalJogosJogados={jogosJogados.length}
              artilharia={artilharia}
              disciplina={disciplina}
            />
          )}
        </div>
      )}
      {jogoSumula && jogoSumula.equipeA && jogoSumula.equipeB && (
        <ErroSumula><SumulaVirtual
          jogoId={jogoSumula.id}
          equipeA={jogoSumula.equipeA}
          equipeB={jogoSumula.equipeB}
          fase={jogoSumula.fase}
          categoria={chaveCamp}
          eliminatorio={!FASES_LIGA.has(jogoSumula.fase)}
          jogado={jogos.find(j => j.id === jogoSumula.id)?.jogado ?? jogoSumula.jogado}
          inscricoes={inscricoes}
          onEncerrar={(ga, gb) => lancarPlacar(jogoSumula.id, adapter.criarResultado(ga, gb))}
          onFechar={() => setJogoSumula(null)}
        /></ErroSumula>
      )}
    </div>
  );
}

function SetupCampeonato({ equipesProntas, equipesIncompletas, onIniciar, criando }: {
  equipesProntas: string[]; equipesIncompletas: EquipeInterclasses[]; onIniciar: (formato: string) => void; criando?: boolean;
}) {
  // Com exatamente 2 times só faz sentido a "Final melhor de 3"; com 3+ ela some.
  const formatosDisponiveis = FORMATOS.filter(f => f.max === undefined ? equipesProntas.length !== 2 : equipesProntas.length === f.max);
  const [formatoEscolhido, setFormato] = useState('double_elim'); // padrão: mata-mata duplo (formato do Interclasses)
  const formato = formatosDisponiveis.some(f => f.id === formatoEscolhido) ? formatoEscolhido : formatosDisponiveis[0].id;
  const podeIniciar = equipesProntas.length >= (FORMATOS.find(f => f.id === formato)?.min ?? 3);

  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
      <h3 className="font-bold text-on-surface text-sm mb-1">Nenhum campeonato criado ainda</h3>
      <div className="flex flex-wrap gap-1.5 mb-3">
        {equipesProntas.length === 0 && <span className="text-xs text-gray-400">Nenhum time completo ainda.</span>}
        {equipesProntas.map(e => (
          <span key={e} className="flex items-center gap-1.5 text-xs text-gray-700 bg-gray-50 border border-gray-100 px-2 py-1 rounded-full">
            <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: corDaEquipe(e) }} />
            {e}
          </span>
        ))}
      </div>
      {equipesIncompletas.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-3 py-2.5 mb-3 flex flex-col gap-1">
          {equipesIncompletas.map(eq => (
            <p key={eq.nomeTime} className="text-amber-700 text-[11px] font-medium">
              <span className="font-bold">{eq.nomeTime}</span> ({eq.alunos.length}/{eq.minimoJogadores}): {mensagemMinimoNaoAtingido(eq.alunos[0]?.modalidade)}
            </p>
          ))}
        </div>
      )}
      <div className="flex flex-col gap-2 mb-4">
        {formatosDisponiveis.map(f => (
          <div
            key={f.id}
            onClick={() => setFormato(f.id)}
            className={cn('flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition-all', formato === f.id ? 'bg-primary/10 border-primary' : 'bg-gray-50 border-gray-100 hover:border-gray-300')}
          >
            <span className="text-xl">{f.icone}</span>
            <div className="flex-1">
              <div className={cn('text-sm font-medium', formato === f.id ? 'text-primary' : 'text-on-surface')}>{f.nome}</div>
              <div className="text-xs text-gray-500">{f.desc} · mín. {f.min} times</div>
            </div>
          </div>
        ))}
      </div>
      <button
        onClick={() => onIniciar(formato)}
        disabled={!podeIniciar || criando}
        className="w-full py-3 rounded-xl bg-primary hover:bg-primary-dark disabled:opacity-40 text-white text-sm font-bold transition-colors"
      >
        {criando ? 'Criando...' : podeIniciar ? '🚀 Iniciar Campeonato' : `Faltam times (mín. ${FORMATOS.find(f => f.id === formato)?.min})`}
      </button>
    </div>
  );
}

// Mata-Mata Duplo: mostra quantas derrotas cada equipe já tem (2 = fora) —
// sem isso não dá pra saber, só olhando a lista de jogos, se um time ainda
// tem chance ou já está eliminado.
function SituacaoEquipesDuplo({ equipes, jogos }: { equipes: string[]; jogos: Jogo[] }) {
  if (equipes.length === 0) return null;
  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
      <h4 className="text-sm sm:text-xs font-bold text-gray-500 uppercase tracking-wide mb-2.5">Situação das equipes</h4>
      <div className="flex flex-col gap-1.5">
        {equipes.map(eq => {
          const derrotas = contarDerrotas(eq, jogos);
          const eliminada = derrotas >= 2;
          return (
            <div key={eq} className={cn('flex items-center justify-between px-3 py-2 rounded-xl', eliminada ? 'bg-gray-50' : 'bg-secondary-container/20')}>
              <span className={cn('flex items-center gap-2 text-base sm:text-sm font-medium', eliminada ? 'text-gray-400 line-through' : 'text-on-surface')}>
                <span className="w-2.5 h-2.5 sm:w-2 sm:h-2 rounded-full flex-shrink-0" style={{ background: corDaEquipe(eq) }} />
                {eq}
              </span>
              <span className={cn('text-sm sm:text-xs font-bold text-right sm:whitespace-nowrap', eliminada ? 'text-error' : derrotas === 1 ? 'text-amber-600' : 'text-on-secondary-container')}>
                {eliminada ? '❌ Eliminado, sem mais chances' : derrotas === 1 ? '⚠️ 1 derrota — só pode perder mais 1' : '✅ Invicto'}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ListaJogos({ titulo, jogos, adapter, onLancar, onSumula, onSumulaJanela, mostrarGrupo, somenteLeitura, grande, colunas = 2 }: {
  titulo: string; jogos: Jogo[]; adapter: ResultadoAdapter; onLancar?: (id: string, r: Resultado) => void; onSumula?: (j: Jogo) => void; onSumulaJanela?: (j: Jogo) => void; mostrarGrupo?: boolean; somenteLeitura?: boolean; grande?: boolean; colunas?: 1 | 2;
}) {
  if (jogos.length === 0) return null;
  return (
    <div>
      <div className={cn('font-bold text-gray-500 uppercase tracking-wider mb-2 px-1', grande ? 'text-sm' : 'text-sm sm:text-xs')}>{titulo}</div>
      <div className={cn('grid grid-cols-1 gap-3', colunas === 2 && 'sm:grid-cols-2')}>
        {jogos.map(j => <CardJogo key={j.id} jogo={j} adapter={adapter} onLancar={onLancar} onSumula={onSumula} onSumulaJanela={onSumulaJanela} mostrarGrupo={mostrarGrupo} somenteLeitura={somenteLeitura} grande={grande} />)}
      </div>
    </div>
  );
}

export function CardJogo({ jogo, adapter, onLancar, onSumula, onSumulaJanela, compacto, mostrarGrupo = true, somenteLeitura = false, grande = false }: {
  jogo: Jogo; adapter: ResultadoAdapter; onLancar?: (id: string, r: Resultado) => void; onSumula?: (j: Jogo) => void; onSumulaJanela?: (j: Jogo) => void; compacto?: boolean; mostrarGrupo?: boolean; somenteLeitura?: boolean; grande?: boolean;
}) {
  const [editando, setEditando] = useState(false);
  const [a, setA] = useState(jogo.resultado ? String(adapter.valorA(jogo.resultado)) : '');
  const [b, setB] = useState(jogo.resultado ? String(adapter.valorB(jogo.resultado)) : '');
  const [erro, setErro] = useState<string | null>(null);
  const ehVencedorOnly = adapter.labelA === '';
  const vencedorA = jogo.jogado && !!jogo.vencedor && jogo.vencedor === jogo.equipeA;
  const vencedorB = jogo.jogado && !!jogo.vencedor && jogo.vencedor === jogo.equipeB;
  // Fora de liga/grupo/suíço é jogo eliminatório (mata-mata simples ou duplo)
  // — precisa sempre de um vencedor pra avançar a chave. Além disso, algumas
  // modalidades (vôlei) nunca têm empate de verdade nem na liga — "1 set pra
  // cada" sempre vira um set decisivo em quadra antes de existir um placar
  // final — então pra essas o empate é bloqueado em QUALQUER fase.
  const eliminatorio = !FASES_LIGA.has(jogo.fase);
  const podeEmpatar = !eliminatorio && adapter.permiteEmpateNaLiga;

  function confirmar(vencedorForcado?: 'A' | 'B') {
    if (!onLancar) return;
    let resultado: Resultado;
    if (ehVencedorOnly) {
      resultado = adapter.criarResultado(vencedorForcado === 'A' ? 1 : 0, vencedorForcado === 'B' ? 1 : 0);
    } else {
      const na = parseInt(a, 10), nb = parseInt(b, 10);
      if (isNaN(na) || isNaN(nb) || na < 0 || nb < 0) return;
      if (!podeEmpatar && na === nb) {
        const motivo = eliminatorio ? 'esse jogo é eliminatório' : 'essa modalidade sempre decide o empate em quadra';
        setErro(`Não pode terminar empatado (${motivo}). ${adapter.mensagemDesempate}`);
        return;
      }
      resultado = adapter.criarResultado(na, nb);
    }
    setErro(null);
    onLancar(jogo.id, resultado);
    setEditando(false);
  }

  const mostraNumeros = !ehVencedorOnly && jogo.jogado && jogo.resultado;
  const foiWO = !!(jogo.resultado as { wo?: boolean } | null)?.wo;

  // W.O.: o time ausente perde por 1 x 0 (marcado como W.O. no resultado).
  function lancarWO(ausente: 'A' | 'B') {
    if (!onLancar || !jogo.equipeA || !jogo.equipeB) return;
    const nomeAusente = ausente === 'A' ? jogo.equipeA : jogo.equipeB;
    const nomePresente = ausente === 'A' ? jogo.equipeB : jogo.equipeA;
    if (!window.confirm(`W.O.: ${nomeAusente} não se apresentou em até 10 minutos do horário previsto (ou não tem 3 atletas em quadra).\n\n${nomePresente} vence por 1 x 0. Confirmar?`)) return;
    setErro(null);
    onLancar(jogo.id, resultadoWO(adapter, ausente));
    setEditando(false);
  }

  return (
    <div className={cn('bg-white rounded-2xl border border-gray-100 shadow-sm relative', compacto ? 'p-3' : grande ? 'p-5' : 'p-4')}>
      {((jogo.grupo && mostrarGrupo) || jogo.fase === 'league' || jogo.fase === 'swiss' || !FASES_LIGA.has(jogo.fase)) && (
        <div className="flex justify-center items-center gap-1.5 mb-2">
          {jogo.grupo && mostrarGrupo && (
            <span className={cn('font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full text-white', grande ? 'text-xs' : 'text-xs sm:text-[10px]')} style={{ background: corDaEquipe(`grupo-${jogo.grupo}`) }}>
              Grupo {jogo.grupo}
            </span>
          )}
          {(jogo.fase === 'league' || jogo.fase === 'swiss') && (
            <span className={cn('font-semibold text-gray-400 uppercase tracking-wider', grande ? 'text-xs' : 'text-xs sm:text-[10px]')}>Rodada {jogo.rodada}</span>
          )}
          {!FASES_LIGA.has(jogo.fase) && (
            <span className={cn('font-semibold text-gray-400 uppercase tracking-wider', grande ? 'text-xs' : 'text-xs sm:text-[10px]')}>{jogo.fase}</span>
          )}
        </div>
      )}
      {jogo.fase === 'Grande Final (decisão)' && !jogo.jogado && (
        <div className={cn('text-center font-bold text-error mb-2', grande ? 'text-xs' : 'text-xs sm:text-[10px]')}>
          🔥 DECISÃO — quem vencer é o campeão
        </div>
      )}
      <div className={cn('flex items-center justify-center text-center flex-wrap', grande ? 'gap-2.5 mb-3' : 'gap-1.5 mb-2.5')}>
        {jogo.equipeA && <span className={cn('rounded-full flex-shrink-0', grande ? 'w-3.5 h-3.5' : 'w-3 h-3 sm:w-2 sm:h-2')} style={{ background: corDaEquipe(jogo.equipeA) }} />}
        <span className={cn(grande ? 'text-lg' : 'text-lg sm:text-xs', vencedorA ? 'font-bold text-on-surface' : 'text-gray-700')}>{jogo.equipeA ?? 'A definir'}</span>
        <span className={cn('font-black text-gray-400', grande ? 'text-base px-1' : 'text-sm sm:text-[10px] px-0.5')}>
          {mostraNumeros ? `${adapter.valorA(jogo.resultado!)} x ${adapter.valorB(jogo.resultado!)}` : 'X'}
        </span>
        <span className={cn(grande ? 'text-lg' : 'text-lg sm:text-xs', vencedorB ? 'font-bold text-on-surface' : 'text-gray-700')}>{jogo.equipeB ?? 'A definir'}</span>
        {jogo.equipeB && <span className={cn('rounded-full flex-shrink-0', grande ? 'w-3.5 h-3.5' : 'w-3 h-3 sm:w-2 sm:h-2')} style={{ background: corDaEquipe(jogo.equipeB) }} />}
      </div>

      {jogo.jogado && foiWO && (
        <div className={cn('text-center font-bold text-amber-600 -mt-1 mb-1', grande ? 'text-xs' : 'text-xs sm:text-[10px]')}>W.O.</div>
      )}
      {somenteLeitura ? (
        jogo.jogado && jogo.resultado ? (
          ehVencedorOnly && (
            <div className={cn('text-center text-gray-500 font-medium py-1 border-t border-gray-50', grande ? 'text-sm' : 'text-sm sm:text-xs')}>{adapter.formatarPlacar(jogo.resultado)}</div>
          )
        ) : !jogo.equipeA || !jogo.equipeB ? (
          <div className={cn('text-center text-gray-400 py-1', grande ? 'text-sm' : 'text-sm sm:text-xs')}>aguardando definição</div>
        ) : (
          <div className={cn('text-center text-gray-400 py-1', grande ? 'text-sm' : 'text-sm sm:text-xs')}>a jogar</div>
        )
      ) : jogo.jogado && jogo.resultado ? (
        <button onClick={() => setEditando(e => !e)} className="w-full text-center text-sm sm:text-xs text-gray-500 hover:text-primary font-medium py-1 border-t border-gray-50">
          {ehVencedorOnly ? adapter.formatarPlacar(jogo.resultado) : 'Editar placar'}
        </button>
      ) : jogo.equipeA && jogo.equipeB ? (
        <button onClick={() => setEditando(e => !e)} className="w-full text-base sm:text-xs font-bold text-white bg-primary hover:bg-primary-dark py-3 sm:py-2 rounded-lg transition-colors">
          📝 Lançar placar
        </button>
      ) : (
        <div className="text-center text-sm sm:text-xs text-gray-400 py-1">aguardando definição</div>
      )}

      {!somenteLeitura && onSumula && !ehVencedorOnly && jogo.equipeA && jogo.equipeB && (
        <div className="flex gap-1.5 mt-2">
          <button
            onClick={() => onSumula(jogo)}
            className={cn('flex-1 font-bold rounded-lg border', jogo.jogado ? 'py-1.5 text-xs text-gray-500 border-gray-200 hover:text-primary' : 'py-3 sm:py-2 text-base sm:text-xs text-primary border-primary/40 bg-primary/5 hover:bg-primary/10')}
          >
            📋 {jogo.jogado ? 'Ver súmula' : 'Súmula virtual (anotar o jogo)'}
          </button>
          {onSumulaJanela && (
            <button
              onClick={() => onSumulaJanela(jogo)}
              title="Abrir a súmula numa janela própria"
              className={cn('font-bold rounded-lg border px-3 text-primary border-primary/40 bg-primary/5 hover:bg-primary/10', jogo.jogado ? 'py-1.5 text-xs' : 'py-3 sm:py-2 text-base sm:text-xs')}
            >
              ↗ Janela
            </button>
          )}
        </div>
      )}

      {!somenteLeitura && editando && jogo.equipeA && jogo.equipeB && (
        <ModalPlacar
          equipeA={jogo.equipeA} equipeB={jogo.equipeB} adapter={adapter}
          a={a} b={b} setA={v => { setA(v); setErro(null); }} setB={v => { setB(v); setErro(null); }} ehVencedorOnly={ehVencedorOnly}
          erro={erro} onConfirmar={confirmar} onWO={lancarWO} onFechar={() => { setEditando(false); setErro(null); }}
        />
      )}
    </div>
  );
}

function ModalPlacar({ equipeA, equipeB, adapter, a, b, setA, setB, ehVencedorOnly, erro, onConfirmar, onWO, onFechar }: {
  equipeA: string; equipeB: string; adapter: ResultadoAdapter;
  a: string; b: string; setA: (v: string) => void; setB: (v: string) => void;
  ehVencedorOnly: boolean; erro?: string | null; onConfirmar: (v?: 'A' | 'B') => void; onWO: (ausente: 'A' | 'B') => void; onFechar: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onFechar}>
      <div className="bg-white rounded-2xl p-5 w-full max-w-xs" onClick={e => e.stopPropagation()}>
        <h4 className="font-bold text-sm text-on-surface mb-3 text-center">{equipeA} × {equipeB}</h4>
        {ehVencedorOnly ? (
          <div className="flex flex-col gap-2">
            <button onClick={() => onConfirmar('A')} className="py-2.5 rounded-xl bg-primary text-white text-sm font-bold">{equipeA} venceu</button>
            <button onClick={() => onConfirmar('B')} className="py-2.5 rounded-xl bg-primary text-white text-sm font-bold">{equipeB} venceu</button>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3 mb-3">
              <div className="flex-1">
                <label className="text-[11px] text-gray-500 block mb-1">{adapter.labelA} — {equipeA}</label>
                <input type="number" min="0" value={a} onChange={e => setA(e.target.value)} autoFocus
                  className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-center text-lg font-bold outline-none focus:border-primary" />
              </div>
              <div className="flex-1">
                <label className="text-[11px] text-gray-500 block mb-1">{adapter.labelB} — {equipeB}</label>
                <input type="number" min="0" value={b} onChange={e => setB(e.target.value)}
                  className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-center text-lg font-bold outline-none focus:border-primary" />
              </div>
            </div>
            {erro && <p className="text-[11px] text-error mb-3">⚠️ {erro}</p>}
            <button onClick={() => onConfirmar()} className="w-full py-2.5 rounded-xl bg-primary text-white text-sm font-bold">Salvar placar</button>
          </>
        )}
        <div className="mt-4 pt-3 border-t border-gray-100">
          <div className="text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-2 text-center">Time não compareceu (W.O. 1 x 0)</div>
          <p className="text-[10px] text-gray-400 text-center mb-2 leading-snug">
            Regra: perde por W.O. o time que não se apresentar até <strong>10 minutos</strong> após o horário previsto.
            Para evitar o W.O., o time precisa de no mínimo <strong>3 atletas</strong> presentes em quadra.
          </p>
          <div className="flex flex-col gap-1.5">
            <button onClick={() => onWO('A')} className="py-2 rounded-xl border border-amber-300 bg-amber-50 text-amber-700 text-xs font-bold hover:bg-amber-100">{equipeA} não compareceu</button>
            <button onClick={() => onWO('B')} className="py-2 rounded-xl border border-amber-300 bg-amber-50 text-amber-700 text-xs font-bold hover:bg-amber-100">{equipeB} não compareceu</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Últimos N resultados de uma equipe (V/E/D), na ordem em que foram jogados.
function formaRecente(equipe: string, jogos: Jogo[], adapter: ResultadoAdapter, limite = 5): ('V' | 'E' | 'D')[] {
  const relevantes = jogos
    .filter(j => j.jogado && !j.isBye && j.resultado && (j.equipeA === equipe || j.equipeB === equipe))
    .sort((x, y) => x.rodada - y.rodada);
  return relevantes.slice(-limite).map(j => {
    const souA = j.equipeA === equipe;
    const venc = adapter.vencedor(j.resultado!);
    if (venc === null) return 'E';
    return (venc === 'A') === souA ? 'V' : 'D';
  });
}

export function Classificacao({ standings, adapter, jogos, compacto, destacarTopN, grande }: {
  standings: Standing[]; adapter: ResultadoAdapter; jogos: Jogo[]; compacto?: boolean; destacarTopN?: number; grande?: boolean;
}) {
  const mostraGols = adapter.labelA !== '';
  const txt = grande ? 'text-sm' : 'text-xs';
  const dot = grande ? 'w-3 h-3' : 'w-2 h-2';
  const py = grande ? 'py-3' : 'py-2';
  return (
    <div className={compacto ? '' : 'bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden'}>
      <div className="overflow-x-auto">
        <table className={cn('w-full', txt)}>
          <thead>
            <tr className="text-left text-gray-500 border-b border-gray-100">
              <th className={cn(py, 'px-3 font-semibold')}>Equipe</th>
              <th className={cn(py, 'px-2 font-semibold text-center')}>P</th>
              <th className={cn(py, 'px-2 font-semibold text-center')}>J</th>
              <th className={cn(py, 'px-2 font-semibold text-center')}>V</th>
              <th className={cn(py, 'px-2 font-semibold text-center')}>E</th>
              <th className={cn(py, 'px-2 font-semibold text-center')}>D</th>
              {mostraGols && <th className={cn(py, 'px-2 font-semibold text-center')}>SG</th>}
              <th className={cn(py, 'px-3 font-semibold text-right')}>Forma</th>
            </tr>
          </thead>
          <tbody>
            {standings.map((s, i) => {
              const lider = i === 0 && s.J > 0;
              const classifica = !lider && destacarTopN != null && i < destacarTopN;
              return (
                <tr key={s.equipe} className={cn('border-b border-gray-50 last:border-0', lider && 'bg-yellow-50', classifica && 'bg-green-50')}>
                  <td className={cn(py, 'px-3 font-medium text-on-surface')}>
                    <div className="flex items-center gap-1.5">
                      <span className="text-gray-400 w-4 flex-shrink-0">{i + 1}.</span>
                      <span className={cn('rounded-full flex-shrink-0', dot)} style={{ background: corDaEquipe(s.equipe) }} />
                      <span className="truncate">{s.equipe}</span>
                      {lider && <Trophy className={cn(grande ? 'w-4 h-4' : 'w-3.5 h-3.5', 'text-yellow-500 flex-shrink-0')} />}
                    </div>
                  </td>
                  <td className={cn(py, 'px-2 text-center font-bold')}>{s.P}</td>
                  <td className={cn(py, 'px-2 text-center text-gray-500')}>{s.J}</td>
                  <td className={cn(py, 'px-2 text-center text-gray-500')}>{s.V}</td>
                  <td className={cn(py, 'px-2 text-center text-gray-500')}>{s.E}</td>
                  <td className={cn(py, 'px-2 text-center text-gray-500')}>{s.D}</td>
                  {mostraGols && <td className={cn(py, 'px-2 text-center text-gray-500')}>{s.SG > 0 ? `+${s.SG}` : s.SG}</td>}
                  <td className={cn(py, 'px-3')}>
                    <div className="flex items-center justify-end gap-1">
                      {formaRecente(s.equipe, jogos, adapter).map((r, idx) => (
                        <span key={idx} className={cn(
                          'rounded-full flex-shrink-0', dot,
                          r === 'V' ? 'bg-green-500' : r === 'D' ? 'bg-red-400' : 'bg-gray-300'
                        )} title={r === 'V' ? 'Vitória' : r === 'D' ? 'Derrota' : 'Empate'} />
                      ))}
                    </div>
                  </td>
                </tr>
              );
            })}
            {standings.length === 0 && (
              <tr><td colSpan={8} className="text-center text-gray-400 py-6">Nenhuma equipe.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RankingArtilhariaDisciplina({ carregando, totalJogosComSumula, totalJogosJogados, artilharia, disciplina }: {
  carregando: boolean;
  totalJogosComSumula: number;
  totalJogosJogados: number;
  artilharia: ReturnType<typeof calcularArtilharia>;
  disciplina: ReturnType<typeof calcularDisciplina>;
}) {
  if (carregando) {
    return (
      <div className="flex gap-2 items-center justify-center py-10 text-gray-500 text-sm">
        <Loader2 className="w-4 h-4 animate-spin" /> Carregando súmulas...
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {totalJogosComSumula < totalJogosJogados && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 text-xs text-amber-800">
          ⚠️ {totalJogosComSumula} de {totalJogosJogados} jogos encerrados têm súmula virtual salva no banco. Jogos sem súmula (placar lançado direto) não entram nesta contagem.
        </div>
      )}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        <div className="px-4 py-2.5 bg-gray-50 border-b border-gray-100 text-sm font-bold text-gray-700">⚽ Artilharia</div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-gray-500 border-b border-gray-100">
                <th className="py-2 px-3 font-semibold">Jogador(a)</th>
                <th className="py-2 px-3 font-semibold">Equipe</th>
                <th className="py-2 px-2 font-semibold text-center">Gols</th>
              </tr>
            </thead>
            <tbody>
              {artilharia.slice(0, 15).map((a, i) => (
                <tr key={`${a.equipe}|${a.nome}`} className="border-b border-gray-50 last:border-0">
                  <td className="py-2 px-3 font-medium text-on-surface">
                    <span className="text-gray-400 w-4 inline-block">{i + 1}.</span> {a.nome}
                  </td>
                  <td className="py-2 px-3 text-gray-500">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: corDaEquipe(a.equipe) }} />
                      {a.equipe}
                    </span>
                  </td>
                  <td className="py-2 px-2 text-center font-bold">{a.gols}</td>
                </tr>
              ))}
              {artilharia.length === 0 && (
                <tr><td colSpan={3} className="text-center text-gray-400 py-6">Nenhum gol registrado na súmula virtual ainda.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        <div className="px-4 py-2.5 bg-gray-50 border-b border-gray-100 text-sm font-bold text-gray-700">🟨🟥 Disciplina</div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-gray-500 border-b border-gray-100">
                <th className="py-2 px-3 font-semibold">Jogador(a)</th>
                <th className="py-2 px-3 font-semibold">Equipe</th>
                <th className="py-2 px-2 font-semibold text-center">🟨</th>
                <th className="py-2 px-2 font-semibold text-center">🟥</th>
                <th className="py-2 px-3 font-semibold">Aviso</th>
              </tr>
            </thead>
            <tbody>
              {disciplina.map(d => (
                <tr key={`${d.equipe}|${d.nome}`} className={cn('border-b border-gray-50 last:border-0', d.suspensoSugerido && 'bg-red-50')}>
                  <td className="py-2 px-3 font-medium text-on-surface">{d.nome}</td>
                  <td className="py-2 px-3 text-gray-500">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: corDaEquipe(d.equipe) }} />
                      {d.equipe}
                    </span>
                  </td>
                  <td className="py-2 px-2 text-center font-bold">{d.amarelos}</td>
                  <td className="py-2 px-2 text-center font-bold text-red-600">{d.vermelhos}</td>
                  <td className="py-2 px-3">
                    {d.suspensoSugerido && (
                      <span className="text-[11px] font-bold text-red-700">
                        ⚠️ Suspensão sugerida{d.vermelhos > 0 ? ' (cartão vermelho)' : ` (${AMARELOS_PARA_SUSPENSAO_SUGERIDA}+ amarelos)`}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {disciplina.length === 0 && (
                <tr><td colSpan={5} className="text-center text-gray-400 py-6">Nenhum cartão registrado na súmula virtual ainda.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <p className="text-[11px] text-gray-400 px-1">
        Suspensão é só um aviso visual, calculado pelos cartões já lançados nas súmulas deste campeonato — o app não impede ninguém de jogar sozinho; a decisão é do professor.
      </p>
    </div>
  );
}

export function Chave({ jogos, adapter, onLancar, onSumula, onSumulaJanela, somenteLeitura, grande }: { jogos: Jogo[]; adapter: ResultadoAdapter; onLancar?: (id: string, r: Resultado) => void; onSumula?: (j: Jogo) => void; onSumulaJanela?: (j: Jogo) => void; somenteLeitura?: boolean; grande?: boolean }) {
  const jogosChave = jogos.filter(j => !FASES_LIGA.has(j.fase));
  const rodadas = Array.from(new Set(jogosChave.map(j => j.rodada))).sort((x, y) => x - y);

  if (rodadas.length === 0) {
    return <div className="text-center text-gray-400 text-sm py-8">Chave ainda não gerada.</div>;
  }

  return (
    <div className="flex gap-4 overflow-x-auto pb-2 -mx-1 px-1">
      {rodadas.map(r => {
        const jogosRodada = jogosChave.filter(j => j.rodada === r).sort((x, y) => (x.bracketIdx ?? 0) - (y.bracketIdx ?? 0));
        const faseLabel = jogosRodada[0]?.fase ?? `Rodada ${r}`;
        return (
          <div key={r} className={cn('flex flex-col gap-3 flex-shrink-0', grande ? 'min-w-[280px]' : 'min-w-[240px]')}>
            <div className={cn('font-bold text-gray-500 uppercase tracking-wider text-center', grande ? 'text-sm' : 'text-xs')}>{faseLabel}</div>
            <div className="flex flex-col gap-3 justify-around flex-1">
              {jogosRodada.map(j => (
                j.isBye
                  ? (
                    <div key={j.id} className={cn('bg-gray-50 rounded-2xl border border-dashed border-gray-200 p-3 text-center text-gray-400', grande ? 'text-sm' : 'text-xs')}>
                      {j.equipeA} avança (bye)
                    </div>
                  )
                  : <CardJogo key={j.id} jogo={j} adapter={adapter} onLancar={onLancar} onSumula={onSumula} onSumulaJanela={onSumulaJanela} compacto={!grande} somenteLeitura={somenteLeitura} grande={grande} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
