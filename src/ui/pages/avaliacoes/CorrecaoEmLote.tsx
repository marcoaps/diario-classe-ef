import React, { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../../../data/supabase';
import { Images, RefreshCw, AlertCircle, CheckCircle2, Save, Trash2, Sparkles, ChevronDown, ChevronUp } from 'lucide-react';
import type { Avaliacao, Aluno } from './tiposCorretorProvas';
import { turmasParaCorrigir } from './tiposCorretorProvas';
import { lancarNotaImpressaNoDiario, percentualDaEntrega, type EntregaImpressa } from '../../../domain/notaProvaImpressa';
import { localAcreParaISO, isoParaLocalAcre } from '../../../domain/atrasoProva';
import { lerFolhaDaFoto, calcularNotaDaFolha, hashDoArquivo } from './leituraFotoFolha';
import { carregarFotoEmCanvas } from '../../../utils/prepararFotoFolha';
import { fetchAutenticado } from '../../../utils/fetchAutenticado';

// ============================================================================
// CORREÇÃO EM LOTE — o professor escolhe várias fotos de uma vez (a pilha da
// turma) e o app lê todas, uma depois da outra, sem IA (mesmo motor da
// correção folha a folha). Depois mostra a lista para conferir:
//   • folhas prontas  → salva todas de uma vez;
//   • dupla marcação  → o professor toca na questão e escolhe a letra;
//   • foto ilegível / de outra avaliação / repetida → não é salva.
// O aluno de cada folha é opcional (dá pra vincular depois em "Correções
// realizadas"); há um botão que usa IA para ler o nome escrito no cabeçalho.
// ============================================================================

type StatusItem = 'fila' | 'lendo' | 'lida' | 'erro' | 'outra' | 'repetida' | 'salva';

interface ItemLote {
  chave: string;
  arquivo: File;
  nomeArquivo: string;
  status: StatusItem;
  mensagem?: string;
  respostas: Record<string, string>;
  /** Respostas lidas pela máquina (para registrar ajustes feitos à mão). */
  respostasLidas: Record<string, string>;
  imagem?: string;
  turmaQr: string;
  qrEncontrado: boolean;
  hash: string;
  alunoId: string;
  discursiva: string;
  /** Mensagem do lançamento no Diário / erro ao salvar. */
  resultadoSalvar?: { ok: boolean; texto: string };
  alunoPelaIA?: boolean;
}

interface Props {
  avaliacao: Avaliacao;
  alunos: Aluno[];
  alunosJaCorrigidos: Set<string>;
  professorNome: string;
  onAlunosCorrigidos: (ids: string[]) => void;
}

const CORES_STATUS: Record<string, string> = {
  correta: 'bg-green-100 text-green-800 border-green-300',
  incorreta: 'bg-red-100 text-red-800 border-red-300',
  branco: 'bg-slate-100 text-slate-600 border-slate-300',
  dupla: 'bg-amber-200 text-amber-900 border-amber-500',
};

export function CorrecaoEmLote({ avaliacao, alunos, alunosJaCorrigidos, professorNome, onAlunosCorrigidos }: Props) {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [itens, setItens] = useState<ItemLote[]>([]);
  const [lendo, setLendo] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [identificando, setIdentificando] = useState(false);
  const [progresso, setProgresso] = useState({ feito: 0, total: 0, rotulo: '' });
  const [aberto, setAberto] = useState<string | null>(null);
  const [questaoEditando, setQuestaoEditando] = useState<{ chave: string; q: string } | null>(null);
  const [entregaManual, setEntregaManual] = useState('');
  const [erroGeral, setErroGeral] = useState('');

  const alternativas = avaliacao.alternativas?.length ? avaliacao.alternativas : ['A', 'B', 'C', 'D'];
  const turmasPossiveis = turmasParaCorrigir(avaliacao.turma_id);
  const temDiscursiva = (avaliacao.valor_total_discursivas || 0) > 0;

  const atualizar = (chave: string, mudanca: Partial<ItemLote> | ((i: ItemLote) => Partial<ItemLote>)) =>
    setItens(prev => prev.map(i => (i.chave === chave ? { ...i, ...(typeof mudanca === 'function' ? mudanca(i) : mudanca) } : i)));

  // ── 1. Ler as fotos ─────────────────────────────────────────────────────
  async function adicionarFotos(e: React.ChangeEvent<HTMLInputElement>) {
    const lista = e.target.files;
    const arquivos: File[] = [];
    if (lista) for (let k = 0; k < lista.length; k++) arquivos.push(lista[k]);
    e.target.value = '';
    if (!arquivos.length) return;
    setErroGeral('');

    const novos: ItemLote[] = arquivos.map((f, n) => ({
      chave: `${Date.now()}-${n}-${f.name}`,
      arquivo: f, nomeArquivo: f.name, status: 'fila',
      respostas: {}, respostasLidas: {}, turmaQr: '', qrEncontrado: false, hash: '', alunoId: '', discursiva: '',
    }));
    setItens(prev => [...prev, ...novos]);
    setLendo(true);

    // Fotos já salvas antes nesta avaliação (mesmo arquivo) não entram de novo.
    const { data: jaSalvas } = await supabase.from('avaliacoes_respostas')
      .select('arquivo_hash').eq('avaliacao_id', avaliacao.id).not('arquivo_hash', 'is', null);
    const hashesVistos = new Set<string>((jaSalvas || []).map((r: any) => r.arquivo_hash as string));
    itens.forEach(i => i.hash && hashesVistos.add(i.hash));

    for (let n = 0; n < novos.length; n++) {
      const item = novos[n];
      setProgresso({ feito: n, total: novos.length, rotulo: item.nomeArquivo });
      atualizar(item.chave, { status: 'lendo' });
      // Deixa a tela respirar entre uma foto e outra (o motor é pesado).
      await new Promise(r => setTimeout(r, 20));
      try {
        const hash = await hashDoArquivo(item.arquivo);
        if (hashesVistos.has(hash)) {
          atualizar(item.chave, { status: 'repetida', hash, mensagem: 'Esta mesma foto já foi enviada/corrigida.' });
          continue;
        }
        hashesVistos.add(hash);
        const leitura = await lerFolhaDaFoto(item.arquivo, avaliacao);
        if (leitura.tipo === 'outra_avaliacao') {
          atualizar(item.chave, { status: 'outra', hash, mensagem: `Folha de outra avaliação (${leitura.codigoLido}).` });
        } else if (leitura.tipo === 'erro') {
          atualizar(item.chave, { status: 'erro', hash, mensagem: leitura.mensagem });
        } else {
          atualizar(item.chave, {
            status: 'lida', hash,
            respostas: leitura.respostas, respostasLidas: leitura.respostas,
            imagem: leitura.imagemConferencia,
            turmaQr: turmasPossiveis.includes(leitura.turmaQr) ? leitura.turmaQr : '',
            qrEncontrado: leitura.qrEncontrado,
            mensagem: leitura.qrEncontrado ? undefined : 'QR não apareceu nítido: confira se é desta avaliação.',
          });
        }
      } catch (err) {
        atualizar(item.chave, { status: 'erro', mensagem: 'Erro ao ler a foto: ' + ((err as Error)?.message || 'tente de novo.') });
      }
    }
    setProgresso({ feito: novos.length, total: novos.length, rotulo: '' });
    setLendo(false);
  }

  // ── 2. Conferência ──────────────────────────────────────────────────────
  function situacao(item: ItemLote, q: string): keyof typeof CORES_STATUS {
    const m = item.respostas[q];
    if (!m) return 'branco';
    if (m === 'AMBIGUA') return 'dupla';
    return m === avaliacao.gabarito[q] ? 'correta' : 'incorreta';
  }

  function escolherLetra(chave: string, q: string, letra: string) {
    atualizar(chave, i => ({ respostas: { ...i.respostas, [q]: letra } }));
    setQuestaoEditando(null);
  }

  const pendencias = (i: ItemLote) => Object.values(i.respostas).filter(v => v === 'AMBIGUA').length;
  const lidas = itens.filter(i => i.status === 'lida');
  const prontas = lidas.filter(i => pendencias(i) === 0);
  const comDupla = lidas.filter(i => pendencias(i) > 0);
  const naoLidas = itens.filter(i => i.status === 'erro' || i.status === 'outra' || i.status === 'repetida');
  const salvas = itens.filter(i => i.status === 'salva');

  // Alunos já escolhidos em outra folha do lote não aparecem de novo.
  const alunosEscolhidosNoLote = useMemo(() => new Set(itens.filter(i => i.alunoId).map(i => i.alunoId)), [itens]);
  function alunosDisponiveis(item: ItemLote): Aluno[] {
    return alunos.filter(a =>
      (!item.turmaQr || a.turma_id === item.turmaQr)
      && !alunosJaCorrigidos.has(a.id)
      && (a.id === item.alunoId || !alunosEscolhidosNoLote.has(a.id)));
  }

  function entrega(): EntregaImpressa | null {
    if (!avaliacao.prazo_integral) return null;
    return { entregue_em: localAcreParaISO(entregaManual) ?? new Date().toISOString(), falta_justificada: false };
  }
  const percentual = percentualDaEntrega(avaliacao, entrega());

  // ── 3. (Opcional) IA lê o nome escrito no cabeçalho ─────────────────────
  async function identificarAlunosComIA() {
    const alvo = lidas.filter(i => !i.alunoId);
    if (!alvo.length) return;
    setIdentificando(true);
    setErroGeral('');
    let falhas = 0;
    for (let n = 0; n < alvo.length; n++) {
      const item = alvo[n];
      setProgresso({ feito: n, total: alvo.length, rotulo: item.nomeArquivo });
      const candidatos = alunosDisponiveis(item);
      if (!candidatos.length) continue;
      try {
        const canvas = await carregarFotoEmCanvas(item.arquivo);
        const menor = document.createElement('canvas');
        const escala = Math.min(1, 1400 / Math.max(canvas.width, canvas.height));
        menor.width = Math.round(canvas.width * escala);
        menor.height = Math.round(canvas.height * escala);
        menor.getContext('2d')!.drawImage(canvas, 0, 0, menor.width, menor.height);
        const base64 = menor.toDataURL('image/jpeg', 0.8).split(',')[1];
        const lista = candidatos.map((a, k) => `a${k}: ${a.turma_id} · nº ${a.numero_chamada ?? '?'} — ${a.nome}`).join('\n');
        const prompt = `A foto mostra uma folha de respostas de prova. No cabeçalho o aluno escreveu à mão o NOME, a TURMA (ex.: 9º Ano E) e o Nº da chamada.
Leia o cabeçalho e diga qual destes alunos é o dono da folha (use nome, turma e número juntos; o nome pode estar abreviado ou com erro de grafia):
${lista}

Responda APENAS com JSON, sem texto fora dele: {"aluno": "<código, ex. a12>" ou null se não tiver certeza razoável}`;
        const resp = await fetchAutenticado('/api/claude', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'claude-sonnet-4-6',
            max_tokens: 60,
            messages: [{ role: 'user', content: [
              { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: base64 } },
              { type: 'text', text: prompt },
            ] }],
          }),
        });
        const corpo = await resp.text();
        const data = JSON.parse(corpo);
        const texto = String(data?.content?.[0]?.text || '');
        const codigo = texto.match(/"aluno"\s*:\s*"a(\d+)"/)?.[1];
        const aluno = codigo !== undefined ? candidatos[Number(codigo)] : undefined;
        if (aluno) {
          // Confere de novo na hora: outra folha pode ter ficado com esse aluno.
          setItens(prev => prev.some(i => i.alunoId === aluno.id)
            ? prev
            : prev.map(i => (i.chave === item.chave ? { ...i, alunoId: aluno.id, alunoPelaIA: true } : i)));
        } else falhas++;
      } catch {
        falhas++;
      }
    }
    setIdentificando(false);
    setProgresso({ feito: 0, total: 0, rotulo: '' });
    if (falhas) setErroGeral(`${falhas} folha(s) ficaram sem aluno: escolha na lista ou vincule depois em "Correções realizadas".`);
  }

  // ── 4. Salvar todas as prontas ──────────────────────────────────────────
  async function salvarProntas() {
    if (!prontas.length) return;
    if (percentual === null) {
      setErroGeral('Prazo encerrado para essa data de entrega. Confira a data (ou corrija folha a folha para marcar falta justificada).');
      return;
    }
    setSalvando(true);
    setErroGeral('');
    const ent = entrega();

    // Próximo código sequencial (COR-000001...), pelo maior já usado.
    const { data: codigos } = await supabase.from('avaliacoes_respostas')
      .select('codigo_anonimo').eq('avaliacao_id', avaliacao.id).not('codigo_anonimo', 'is', null);
    let ultimo = (codigos || []).reduce((m: number, r: any) => {
      const n = parseInt(String(r.codigo_anonimo).replace(/\D/g, ''), 10);
      return Number.isFinite(n) && n > m ? n : m;
    }, 0);

    const vinculados: string[] = [];
    for (let n = 0; n < prontas.length; n++) {
      const item = prontas[n];
      setProgresso({ feito: n, total: prontas.length, rotulo: item.nomeArquivo });
      const nota = calcularNotaDaFolha(avaliacao, item.respostas, parseFloat(item.discursiva.replace(',', '.')) || 0);
      const alunoId = item.alunoId || null;
      ultimo += 1;
      const codigo = `COR-${String(ultimo).padStart(6, '0')}`;
      const { error } = await supabase.from('avaliacoes_respostas').insert({
        avaliacao_id: avaliacao.id,
        aluno_id: alunoId,
        codigo_anonimo: codigo,
        grupo_codigo: avaliacao.turma_id,
        respostas: item.respostas,
        acertos: nota.acertos,
        erros: nota.erros,
        brancas: nota.brancas,
        ambiguas: nota.ambiguas,
        nota_objetiva: nota.notaObjetiva,
        nota_discursiva: nota.notaDiscursiva,
        nota_final: nota.notaFinal,
        nota: nota.notaFinal,
        confianca: nota.confianca,
        revisada: true,
        identificacao_manual: !!alunoId,
        arquivo_hash: item.hash || null,
        metodo_scan: 'qr',
        escaneado_em: new Date().toISOString(),
        professor_nome: professorNome.trim() || null,
        ...(ent ?? {}),
      });
      if (error) {
        atualizar(item.chave, { resultadoSalvar: { ok: false, texto: error.code === '23505' && alunoId
          ? 'Esse aluno já tem correção nesta avaliação. Troque o aluno ou deixe sem aluno.'
          : 'Erro ao salvar: ' + error.message } });
        continue;
      }

      // Ajustes feitos à mão (mesma regra da correção folha a folha).
      const ajustes = Object.keys(item.respostas)
        .filter(q => item.respostasLidas[q] && item.respostasLidas[q] !== 'AMBIGUA' && item.respostasLidas[q] !== item.respostas[q])
        .map(q => ({ avaliacao_id: avaliacao.id, aluno_id: alunoId, questao: q, resposta_anterior: item.respostasLidas[q], resposta_nova: item.respostas[q] }));
      if (ajustes.length) await supabase.from('avaliacoes_respostas_ajustes').insert(ajustes);

      let resultadoSalvar: ItemLote['resultadoSalvar'] = { ok: true, texto: `Salva como ${codigo}${alunoId ? '' : ' (sem aluno)'}.` };
      const aluno = alunoId ? alunos.find(a => a.id === alunoId) : null;
      if (aluno) {
        vinculados.push(aluno.id);
        const r = await lancarNotaImpressaNoDiario(avaliacao, aluno, nota.notaFinal, ent);
        resultadoSalvar = r.erro
          ? { ok: false, texto: `Salva como ${codigo}, mas a nota não foi para o Diário: ${r.erro}` }
          : { ok: true, texto: `Salva como ${codigo} e lançada no Diário.` };
      }
      atualizar(item.chave, { status: 'salva', resultadoSalvar });
    }
    if (vinculados.length) onAlunosCorrigidos(vinculados);
    setProgresso({ feito: 0, total: 0, rotulo: '' });
    setSalvando(false);
  }

  function remover(chave: string) {
    setItens(prev => prev.filter(i => i.chave !== chave));
  }

  const ocupado = lendo || salvando || identificando;

  // ── Tela ────────────────────────────────────────────────────────────────
  function cartao(item: ItemLote) {
    const lida = item.status === 'lida' || item.status === 'salva';
    const nota = lida ? calcularNotaDaFolha(avaliacao, item.respostas, parseFloat(item.discursiva.replace(',', '.')) || 0) : null;
    const pend = pendencias(item);
    const expandido = aberto === item.chave;
    const aluno = alunos.find(a => a.id === item.alunoId);
    const borda = item.status === 'salva' ? 'border-green-400'
      : item.status === 'lida' ? (pend ? 'border-amber-400' : 'border-primary/40')
      : item.status === 'fila' || item.status === 'lendo' ? 'border-outline-variant' : 'border-red-300';

    return (
      <div key={item.chave} className={`bg-surface border-2 ${borda} rounded-2xl p-3 space-y-2`}>
        <div className="flex items-start gap-2">
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-on-surface truncate">
              {aluno ? `${aluno.turma_id} · ${aluno.numero_chamada ?? '?'} — ${aluno.nome}` : item.nomeArquivo}
            </p>
            <p className="text-[11px] text-on-surface-variant">
              {item.status === 'fila' && 'Na fila…'}
              {item.status === 'lendo' && 'Lendo…'}
              {lida && nota && `${nota.acertos}/${avaliacao.quantidade_objetivas} acertos${item.turmaQr ? ` · turma ${item.turmaQr}` : ''}`}
              {item.status === 'salva' && ' · salva'}
            </p>
          </div>
          {nota && <span className="text-lg font-bold text-primary whitespace-nowrap">{nota.notaFinal.toFixed(1)}</span>}
          {item.status === 'lendo' && <RefreshCw className="w-4 h-4 animate-spin text-primary" />}
          {item.status !== 'salva' && !ocupado && (
            <button onClick={() => remover(item.chave)} className="p-1 text-on-surface-variant" aria-label="Tirar do lote">
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>

        {item.mensagem && (
          <p className={`text-xs flex gap-1 items-start ${item.status === 'lida' ? 'text-amber-800' : 'text-red-700'}`}>
            <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" /> {item.mensagem}
          </p>
        )}

        {lida && (
          <>
            <div className="flex flex-wrap gap-1">
              {Array.from({ length: avaliacao.quantidade_objetivas }, (_, k) => String(k + 1)).map(q => {
                const s = situacao(item, q);
                const marcada = item.respostas[q];
                return (
                  <button key={q} disabled={item.status === 'salva'}
                    onClick={() => setQuestaoEditando(questaoEditando?.chave === item.chave && questaoEditando.q === q ? null : { chave: item.chave, q })}
                    className={`px-2 py-1 rounded-lg border text-xs font-semibold ${CORES_STATUS[s]} ${questaoEditando?.chave === item.chave && questaoEditando.q === q ? 'ring-2 ring-primary' : ''}`}>
                    {q}·{marcada === 'AMBIGUA' ? '?' : marcada || '–'}
                  </button>
                );
              })}
            </div>
            {pend > 0 && item.status === 'lida' && (
              <p className="text-xs text-amber-800">Dupla marcação em {pend} questão(ões) (“?”): toque nela e escolha a letra.</p>
            )}
            {questaoEditando?.chave === item.chave && (
              <div className="flex gap-1 items-center">
                <span className="text-xs text-on-surface-variant mr-1">Questão {questaoEditando.q}:</span>
                {alternativas.map(l => (
                  <button key={l} onClick={() => escolherLetra(item.chave, questaoEditando.q, l)}
                    className="w-9 h-9 rounded-full border border-outline-variant bg-background text-sm font-bold text-on-surface">{l}</button>
                ))}
                <button onClick={() => escolherLetra(item.chave, questaoEditando.q, '')}
                  className="px-2 h-9 rounded-full border border-outline-variant bg-background text-xs text-on-surface-variant">em branco</button>
              </div>
            )}

            {item.status === 'lida' && alunos.length > 0 && (
              <select value={item.alunoId} onChange={e => atualizar(item.chave, { alunoId: e.target.value, alunoPelaIA: false })}
                className="w-full px-2 py-2 rounded-lg border border-outline-variant bg-background text-sm text-on-surface">
                <option value="">— aluno (opcional) —</option>
                {(item.turmaQr ? [item.turmaQr] : turmasPossiveis).map(t => {
                  const daTurma = alunosDisponiveis(item).filter(a => a.turma_id === t);
                  return daTurma.length ? (
                    <optgroup key={t} label={t}>
                      {daTurma.map(a => <option key={a.id} value={a.id}>{a.numero_chamada ?? '?'} — {a.nome}</option>)}
                    </optgroup>
                  ) : null;
                })}
              </select>
            )}
            {item.alunoPelaIA && item.status === 'lida' && (
              <p className="text-[11px] text-primary flex items-center gap-1"><Sparkles className="w-3 h-3" /> Aluno sugerido pela IA: confira o nome na foto.</p>
            )}

            {item.status === 'lida' && temDiscursiva && (
              <label className="flex items-center gap-2 text-xs text-on-surface-variant">
                Discursivas (0 a {avaliacao.valor_total_discursivas}):
                <input inputMode="decimal" value={item.discursiva} placeholder="0"
                  onChange={e => atualizar(item.chave, { discursiva: e.target.value })}
                  className="w-16 px-2 py-1 rounded-lg border border-outline-variant bg-background text-sm text-on-surface" />
              </label>
            )}

            {item.imagem && (
              <button onClick={() => setAberto(expandido ? null : item.chave)} className="text-xs text-primary font-semibold flex items-center gap-1">
                {expandido ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                {expandido ? 'Esconder foto' : 'Ver o que foi lido'}
              </button>
            )}
            {expandido && item.imagem && (
              <img src={item.imagem} alt="Leitura da folha" className="w-full max-w-xs mx-auto rounded-lg border border-outline-variant" />
            )}
          </>
        )}

        {item.resultadoSalvar && (
          <p className={`text-xs ${item.resultadoSalvar.ok ? 'text-green-800' : 'text-red-700'}`}>{item.resultadoSalvar.texto}</p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-24">
      <div className="bg-secondary-container rounded-2xl p-4">
        <p className="text-sm font-medium text-on-secondary-container">Escolha todas as fotos da pilha de uma vez.</p>
        <p className="text-xs text-on-secondary-container mt-1">
          Uma folha por foto, inteira e com o QR. As respostas são lidas no próprio celular, sem IA. Depois você confere e salva tudo junto.
        </p>
      </div>

      <div style={{ position: 'relative' }} className={`rounded-2xl border-2 border-dashed border-slate-400 ${ocupado ? 'opacity-60' : ''}`}>
        <input ref={inputRef} type="file" accept="image/*" multiple disabled={ocupado} onChange={adicionarFotos}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer' }} />
        <div className="flex flex-col items-center gap-1 py-6 pointer-events-none">
          <Images className="w-8 h-8 text-slate-500" />
          <span className="text-sm font-semibold text-slate-800">{itens.length ? 'Adicionar mais fotos' : 'Escolher fotos da galeria'}</span>
          <span className="text-xs text-slate-500">Pode selecionar várias de uma vez</span>
        </div>
      </div>

      {ocupado && progresso.total > 0 && (
        <div className="bg-surface border border-outline-variant rounded-2xl p-3 space-y-2">
          <p className="text-xs text-on-surface flex items-center gap-2">
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            {lendo ? 'Lendo' : salvando ? 'Salvando' : 'Identificando alunos'} {Math.min(progresso.feito + 1, progresso.total)} de {progresso.total}…
          </p>
          <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
            <div className="h-full bg-primary transition-all" style={{ width: `${(progresso.feito / progresso.total) * 100}%` }} />
          </div>
        </div>
      )}

      {itens.length > 0 && (
        <div className="grid grid-cols-4 gap-2 text-center">
          {[
            { n: prontas.length, t: 'prontas', c: 'text-primary' },
            { n: comDupla.length, t: 'conferir', c: 'text-amber-700' },
            { n: naoLidas.length, t: 'não lidas', c: 'text-red-700' },
            { n: salvas.length, t: 'salvas', c: 'text-green-700' },
          ].map(x => (
            <div key={x.t} className="bg-surface border border-outline-variant rounded-xl py-2">
              <p className={`text-lg font-bold ${x.c}`}>{x.n}</p>
              <p className="text-[10px] text-on-surface-variant">{x.t}</p>
            </div>
          ))}
        </div>
      )}

      {lidas.length > 0 && alunos.length > 0 && lidas.some(i => !i.alunoId) && (
        <button onClick={identificarAlunosComIA} disabled={ocupado}
          className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border border-primary text-primary text-sm font-semibold disabled:opacity-50">
          <Sparkles className="w-4 h-4" /> Identificar alunos pelo nome escrito (IA)
        </button>
      )}

      {avaliacao.prazo_integral && lidas.length > 0 && (
        <label className="flex flex-col gap-1 bg-surface border border-outline-variant rounded-2xl p-3">
          <span className="text-xs font-semibold text-on-surface-variant">Quando a pilha foi entregue (horário do Acre)</span>
          <input type="datetime-local" value={entregaManual || isoParaLocalAcre(new Date().toISOString())}
            onChange={e => setEntregaManual(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-outline-variant bg-background text-sm text-on-surface" />
          <span className={`text-xs font-semibold ${percentual === null ? 'text-red-700' : percentual < 100 ? 'text-amber-800' : 'text-green-800'}`}>
            {percentual === null ? 'Prazo encerrado para essa data.' : percentual < 100 ? `Com atraso: vale ${percentual}%.` : 'No prazo: vale 100%.'}
          </span>
        </label>
      )}

      {erroGeral && (
        <div className="bg-red-50 border border-red-200 text-red-800 rounded-xl px-3 py-2 text-xs flex gap-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0" /> {erroGeral}
        </div>
      )}

      <div className="space-y-2">
        {/* Primeiro as que pedem atenção, depois prontas, não lidas e salvas. */}
        {[...comDupla, ...itens.filter(i => i.status === 'fila' || i.status === 'lendo'), ...prontas, ...naoLidas, ...salvas].map(cartao)}
      </div>

      {salvas.length > 0 && !ocupado && (
        <button onClick={() => navigate(`/avaliacoes/correcoes/${avaliacao.id}`)}
          className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border border-outline-variant text-on-surface text-sm font-semibold">
          <CheckCircle2 className="w-4 h-4" /> Ver correções realizadas
        </button>
      )}

      {prontas.length > 0 && (
        <div className="fixed bottom-20 left-4 right-4 max-w-md mx-auto z-20">
          <button onClick={salvarProntas} disabled={ocupado || percentual === null}
            className="w-full flex items-center justify-center gap-2 py-3 rounded-2xl bg-primary text-on-primary font-semibold shadow-lg disabled:opacity-60">
            {salvando ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Salvar {prontas.length} folha{prontas.length > 1 ? 's' : ''} pronta{prontas.length > 1 ? 's' : ''}
            {comDupla.length > 0 ? ` (${comDupla.length} p/ conferir)` : ''}
          </button>
        </div>
      )}
    </div>
  );
}
