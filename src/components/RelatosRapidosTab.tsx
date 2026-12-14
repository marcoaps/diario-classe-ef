import React, { useEffect, useMemo, useState } from 'react';
import { format } from 'date-fns';
import {
  Mic, Square, Loader2, Save, Copy, FileDown, Trash2, Search, PencilLine,
  ChevronDown, X, Check, MessageSquareText, RotateCcw,
} from 'lucide-react';
import { cn } from '../ui/AppLayout';
import { supabase, buscarAlunos } from '../data/supabase';
import { TURMAS_EF } from '../domain/turmasEf';
import { useAudioRecorder } from '../hooks/useAudioRecorder';
import {
  TIPOS_RELATO, formatarRelato, dataBR, type RelatoRapido, type TipoRelato,
} from '../utils/formatarRelato';
import { exportarRelatosPDF } from '../utils/exportarRelatosPDF';

const LIMITE_S = 120;
const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

interface Rascunho {
  tipo: TipoRelato;
  resumo: string;
  relato_formal: string;
  encaminhamento: string;
  transcricao_bruta: string;
}
const RASCUNHO_VAZIO: Rascunho = {
  tipo: 'Atendimento / Conversa', resumo: '', relato_formal: '', encaminhamento: '', transcricao_bruta: '',
};

function blobParaBase64(blob: Blob): Promise<string> {
  return new Promise((ok, erro) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1] ?? '');
    r.onerror = () => erro(r.error);
    r.readAsDataURL(blob);
  });
}

const inputCls = 'w-full bg-surface border border-gray-300 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20';

export function RelatosRapidosTab() {
  const [data, setData] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [turma, setTurma] = useState<string>('');
  const [nomesTurma, setNomesTurma] = useState<string[]>([]);
  const [alunosSel, setAlunosSel] = useState<string[]>([]);

  const rec = useAudioRecorder(LIMITE_S);
  const [processando, setProcessando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [rascunho, setRascunho] = useState<Rascunho | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [textoManual, setTextoManual] = useState('');
  const [modoTexto, setModoTexto] = useState(false);

  const [relatos, setRelatos] = useState<RelatoRapido[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [fTurma, setFTurma] = useState('');
  const [fTipo, setFTipo] = useState('');
  const [busca, setBusca] = useState('');

  // Alunos da turma escolhida (reaproveita a mesma busca das outras telas).
  useEffect(() => {
    setAlunosSel([]);
    if (!turma) { setNomesTurma([]); return; }
    let vivo = true;
    buscarAlunos(turma).then(l => { if (vivo) setNomesTurma(l.map((a: any) => a.nome as string)); });
    return () => { vivo = false; };
  }, [turma]);

  const carregarRelatos = async () => {
    setCarregando(true);
    const { data: linhas, error } = await supabase
      .from('relatos_rapidos').select('*')
      .order('data', { ascending: false }).order('created_at', { ascending: false }).limit(300);
    if (error) setErro('Não consegui carregar o histórico. A tabela relatos_rapidos já foi criada no Supabase?');
    setRelatos((linhas as RelatoRapido[]) ?? []);
    setCarregando(false);
  };
  useEffect(() => { carregarRelatos(); }, []);

  const flash = (m: string) => { setAviso(m); window.setTimeout(() => setAviso(null), 2200); };

  const processar = async (corpo: Record<string, unknown>) => {
    setProcessando(true); setErro(null);
    try {
      const { data: s } = await supabase.auth.getSession();
      const res = await fetch('/api/gerar-relato', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.session?.access_token ?? ''}` },
        body: JSON.stringify({ ...corpo, contextoTurma: { turma: turma || undefined, alunos: nomesTurma } }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || `Erro HTTP ${res.status}`);
      setRascunho({
        tipo: json.tipo, resumo: json.resumo, relato_formal: json.relato_formal,
        encaminhamento: json.encaminhamento, transcricao_bruta: json.transcricao_bruta,
      });
      const citados: string[] = (json.nomes_identificados ?? []).filter((n: string) => nomesTurma.includes(n));
      if (citados.length) setAlunosSel(a => Array.from(new Set([...a, ...citados])));
    } catch (e: any) {
      setErro(e.message || 'Falha ao processar o relato.');
    } finally {
      setProcessando(false);
    }
  };

  // Ao parar a gravação, envia o áudio automaticamente.
  useEffect(() => {
    if (!rec.audioBlob) return;
    (async () => {
      const base64 = await blobParaBase64(rec.audioBlob!);
      await processar({ audio: base64, mimeType: rec.audioBlob!.type });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rec.audioBlob]);

  const alternarAluno = (nome: string) =>
    setAlunosSel(l => (l.includes(nome) ? l.filter(n => n !== nome) : [...l, nome]));

  const atual = (): RelatoRapido | null => rascunho && {
    data, turma_nome: turma || null, alunos_envolvidos: alunosSel, tipo: rascunho.tipo,
    resumo: rascunho.resumo.trim(), relato_formal: rascunho.relato_formal.trim(),
    encaminhamento: rascunho.encaminhamento.trim() || null,
    transcricao_bruta: rascunho.transcricao_bruta || null,
  };

  const copiar = async (r: RelatoRapido) => {
    try { await navigator.clipboard.writeText(formatarRelato(r)); flash('Texto copiado!'); }
    catch { flash('Não consegui copiar.'); }
  };

  const salvar = async () => {
    const r = atual();
    if (!r) return;
    if (!r.resumo || !r.relato_formal) { setErro('Preencha o resumo e o relato.'); return; }
    setSalvando(true); setErro(null);
    const { data: u } = await supabase.auth.getUser();
    const { error } = await supabase.from('relatos_rapidos').insert({ ...r, user_id: u.user?.id });
    setSalvando(false);
    if (error) { setErro('Erro ao salvar: ' + error.message); return; }
    flash('Relato salvo!');
    setRascunho(null); setTextoManual(''); setModoTexto(false); setAlunosSel([]); rec.resetRecording();
    carregarRelatos();
  };

  const excluir = async (id: string) => {
    if (!window.confirm('Excluir este relato?')) return;
    const { error } = await supabase.from('relatos_rapidos').delete().eq('id', id);
    if (error) { setErro('Erro ao excluir: ' + error.message); return; }
    setRelatos(l => l.filter(r => r.id !== id));
  };

  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return relatos.filter(r =>
      (!fTurma || (fTurma === '__geral' ? !r.turma_nome : r.turma_nome === fTurma)) &&
      (!fTipo || r.tipo === fTipo) &&
      (!q || [r.resumo, r.relato_formal, r.encaminhamento ?? '', ...r.alunos_envolvidos].join(' ').toLowerCase().includes(q))
    );
  }, [relatos, fTurma, fTipo, busca]);

  const ocupado = rec.isRecording || processando;

  return (
    <div className="pb-8 space-y-4">
      <div className="flex items-center gap-2 pt-2">
        <MessageSquareText className="w-5 h-5 text-primary" />
        <h2 className="text-xl font-bold tracking-tight text-primary-dark flex-1">Relatos Rápidos</h2>
      </div>

      {/* Contexto */}
      <section className="bg-surface rounded-2xl border border-outline-variant p-3 space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-xs font-semibold text-gray-500 mb-1 block">DATA</label>
            <input type="date" value={data} onChange={e => setData(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-500 mb-1 block">TURMA</label>
            <select value={turma} onChange={e => setTurma(e.target.value)} className={inputCls}>
              <option value="">Geral / Sem turma</option>
              {TURMAS_EF.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
        </div>
        {turma && nomesTurma.length > 0 && (
          <div>
            <label className="text-xs font-semibold text-gray-500 mb-1 block">ALUNO(S) ENVOLVIDO(S) (opcional)</label>
            <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
              {nomesTurma.map(n => (
                <button key={n} onClick={() => alternarAluno(n)}
                  className={cn('px-2.5 py-1 rounded-full text-xs font-semibold border transition-all',
                    alunosSel.includes(n) ? 'bg-primary text-white border-primary' : 'bg-gray-100 text-gray-600 border-transparent')}>
                  {n}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Gravação */}
      {!rascunho && (
        <section className="bg-surface rounded-2xl border border-outline-variant p-4 flex flex-col items-center gap-3">
          {processando ? (
            <div className="flex flex-col items-center gap-2 py-6 text-primary">
              <Loader2 className="w-10 h-10 animate-spin" />
              <p className="text-sm font-semibold">Transcrevendo e estruturando relato...</p>
            </div>
          ) : (
            <>
              <button
                onClick={rec.isRecording ? rec.stopRecording : rec.startRecording}
                aria-label={rec.isRecording ? 'Parar e processar' : 'Gravar relato'}
                className={cn(
                  'w-28 h-28 rounded-full flex flex-col items-center justify-center gap-1 text-white font-bold shadow-lg transition-all active:scale-95',
                  rec.isRecording ? 'bg-red-600 animate-pulse' : 'bg-primary hover:bg-primary-dark'
                )}
              >
                {rec.isRecording ? <Square className="w-8 h-8 fill-white" /> : <Mic className="w-10 h-10" />}
                <span className="text-xs">{rec.isRecording ? 'Parar' : 'Gravar Relato'}</span>
              </button>
              {rec.isRecording ? (
                <p className="text-lg font-mono font-bold text-red-600">
                  {mmss(rec.recordingTime)} <span className="text-xs text-gray-400">/ {mmss(LIMITE_S)}</span>
                </p>
              ) : (
                <p className="text-xs text-gray-500">Toque, fale o ocorrido (até 2 min) e toque de novo para processar.</p>
              )}
            </>
          )}
          {(rec.error || erro) && <p className="text-sm text-red-600 text-center">{rec.error || erro}</p>}

          {!ocupado && (
            <div className="w-full">
              {!modoTexto ? (
                <button onClick={() => setModoTexto(true)}
                  className="mx-auto flex items-center gap-1.5 text-xs font-semibold text-primary">
                  <PencilLine className="w-3.5 h-3.5" /> Prefiro digitar
                </button>
              ) : (
                <div className="space-y-2">
                  <textarea value={textoManual} onChange={e => setTextoManual(e.target.value)} rows={4}
                    placeholder="Descreva o ocorrido com suas palavras..." className={inputCls} />
                  <div className="flex gap-2">
                    <button disabled={!textoManual.trim()} onClick={() => processar({ texto: textoManual })}
                      className="flex-1 py-2.5 bg-primary text-white rounded-xl text-sm font-bold disabled:opacity-50 flex items-center justify-center gap-1.5">
                      <Check className="w-4 h-4" /> Estruturar com IA
                    </button>
                    <button onClick={() => setRascunho({ ...RASCUNHO_VAZIO, relato_formal: textoManual, transcricao_bruta: textoManual })}
                      className="flex-1 py-2.5 bg-secondary-container text-on-secondary-container rounded-xl text-sm font-bold">
                      Escrever manualmente
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Revisão */}
      {rascunho && (
        <section className="bg-surface rounded-2xl border border-primary/30 p-3 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-primary-dark">Revise antes de salvar</h3>
            <button onClick={() => { setRascunho(null); rec.resetRecording(); }}
              className="flex items-center gap-1 text-xs font-semibold text-gray-500">
              <RotateCcw className="w-3.5 h-3.5" /> Refazer
            </button>
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-500 mb-1 block">CATEGORIA</label>
            <select value={rascunho.tipo} onChange={e => setRascunho({ ...rascunho, tipo: e.target.value as TipoRelato })} className={inputCls}>
              {TIPOS_RELATO.map(t => <option key={t}>{t}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-500 mb-1 block">RESUMO</label>
            <input value={rascunho.resumo} onChange={e => setRascunho({ ...rascunho, resumo: e.target.value })} className={inputCls} />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-500 mb-1 block">RELATO FORMALIZADO</label>
            <textarea rows={6} value={rascunho.relato_formal} onChange={e => setRascunho({ ...rascunho, relato_formal: e.target.value })} className={inputCls} />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-500 mb-1 block">ENCAMINHAMENTO / AÇÃO TOMADA</label>
            <textarea rows={2} value={rascunho.encaminhamento} onChange={e => setRascunho({ ...rascunho, encaminhamento: e.target.value })} className={inputCls} />
          </div>
          {alunosSel.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {alunosSel.map(n => (
                <span key={n} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-secondary-container text-on-secondary-container text-xs font-semibold">
                  {n}<button onClick={() => alternarAluno(n)} aria-label={`Remover ${n}`}><X className="w-3 h-3" /></button>
                </span>
              ))}
            </div>
          )}
          {rascunho.transcricao_bruta && (
            <details className="group rounded-xl bg-gray-50 border border-gray-200 px-3 py-2">
              <summary className="flex items-center justify-between text-xs font-semibold text-gray-600 cursor-pointer list-none">
                Ver transcrição original <ChevronDown className="w-4 h-4 group-open:rotate-180 transition-transform" />
              </summary>
              <p className="mt-2 text-xs text-gray-600 whitespace-pre-wrap">{rascunho.transcricao_bruta}</p>
            </details>
          )}
          {erro && <p className="text-sm text-red-600">{erro}</p>}
          <div className="grid grid-cols-2 gap-2">
            <button onClick={salvar} disabled={salvando}
              className="py-3 bg-primary text-white rounded-xl font-bold shadow-sm flex items-center justify-center gap-1.5 disabled:opacity-50">
              {salvando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Salvar Relato
            </button>
            <button onClick={() => { const r = atual(); if (r) copiar(r); }}
              className="py-3 bg-secondary-container text-on-secondary-container rounded-xl font-bold flex items-center justify-center gap-1.5">
              <Copy className="w-4 h-4" /> Copiar Texto
            </button>
          </div>
        </section>
      )}

      {/* Histórico */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-primary-dark">Histórico ({filtrados.length})</h3>
          {filtrados.length > 0 && (
            <button onClick={() => exportarRelatosPDF(filtrados, fTurma && fTurma !== '__geral' ? `Relatorio da turma ${fTurma}` : 'Relatorio de Registros')}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-secondary-container text-on-secondary-container text-xs font-semibold">
              <FileDown className="w-3.5 h-3.5" /> PDF consolidado
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <select value={fTurma} onChange={e => setFTurma(e.target.value)} className={inputCls}>
            <option value="">Todas as turmas</option>
            <option value="__geral">Geral / Sem turma</option>
            {TURMAS_EF.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
          <select value={fTipo} onChange={e => setFTipo(e.target.value)} className={inputCls}>
            <option value="">Todos os tipos</option>
            {TIPOS_RELATO.map(t => <option key={t}>{t}</option>)}
          </select>
        </div>
        <div className="relative">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar por texto ou aluno"
            className={cn(inputCls, 'pl-9')} />
        </div>

        {carregando ? (
          <div className="py-6 flex justify-center text-primary"><Loader2 className="w-6 h-6 animate-spin" /></div>
        ) : filtrados.length === 0 ? (
          <p className="text-sm text-gray-500 text-center py-6">Nenhum relato encontrado.</p>
        ) : filtrados.map(r => (
          <article key={r.id} className="bg-surface rounded-2xl border border-outline-variant p-3 space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-bold text-primary-dark">{r.resumo}</p>
                <p className="text-[11px] text-gray-500">{dataBR(r.data)} · {r.turma_nome || 'Geral'} · {r.tipo}</p>
              </div>
              <div className="flex gap-1 shrink-0">
                <button onClick={() => copiar(r)} aria-label="Copiar" className="p-2 rounded-lg bg-gray-100 text-gray-600"><Copy className="w-4 h-4" /></button>
                <button onClick={() => exportarRelatosPDF([r])} aria-label="Exportar PDF" className="p-2 rounded-lg bg-gray-100 text-gray-600"><FileDown className="w-4 h-4" /></button>
                <button onClick={() => r.id && excluir(r.id)} aria-label="Excluir" className="p-2 rounded-lg bg-red-50 text-red-600"><Trash2 className="w-4 h-4" /></button>
              </div>
            </div>
            {r.alunos_envolvidos.length > 0 && <p className="text-xs text-gray-600"><b>Alunos:</b> {r.alunos_envolvidos.join(', ')}</p>}
            <p className="text-xs text-gray-700 whitespace-pre-wrap">{r.relato_formal}</p>
            {r.encaminhamento && <p className="text-xs text-gray-600"><b>Encaminhamento:</b> {r.encaminhamento}</p>}
          </article>
        ))}
      </section>

      {aviso && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-50 bg-gray-900 text-white text-sm font-semibold px-4 py-2 rounded-full shadow-lg">{aviso}</div>
      )}
    </div>
  );
}
