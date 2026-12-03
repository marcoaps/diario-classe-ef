import React, { useEffect, useState } from 'react';
import { KeyRound, FileText, Loader2 } from 'lucide-react';
import { supabase } from '../../data/supabase';
import { getTurmasDoGrupo } from './ProvasOnline';
import { chaveTurma } from '../../domain/usePendentesProva';
import { exportarCodigosAlunosWord, type TurmaCodigos } from './exportarCodigosAlunos';

const MIGRACAO = 'Falta rodar o SQL "prova_online_codigo_aluno.sql" no Supabase (uma vez).';

const BOTAO = 'min-h-11 flex items-center justify-center gap-2 py-3 rounded-2xl text-sm font-bold active:scale-95 transition-all disabled:opacity-40';
const PRINCIPAL = `${BOTAO} bg-primary text-on-primary`;
const SECUNDARIO = `${BOTAO} bg-surface-container text-on-surface border border-outline-variant`;

type Prova = { id: string; titulo: string; turma_id?: string | null };

const mensagem = (e: any) => {
  const m = String(e?.message || e);
  return /exigir_codigo_aluno|aluno_codigos_prova|prova_gerar_codigos_alunos|schema cache|does not exist/i.test(m)
    ? MIGRACAO : 'Erro: ' + m;
};

export function CodigosAlunos({ provas, turmas }: { provas: Prova[]; turmas: string[] }) {
  const [provaId, setProvaId] = useState('');
  const [exige, setExige] = useState<boolean | null>(null);
  const [ocupado, setOcupado] = useState<'baixar' | 'exigir' | null>(null);
  const [aviso, setAviso] = useState<{ texto: string; erro?: boolean } | null>(null);
  const prova = provas.find(p => p.id === provaId) ?? null;

  useEffect(() => {
    if (!provas.some(p => p.id === provaId)) setProvaId(provas[0]?.id ?? '');
  }, [provas, provaId]);

  useEffect(() => {
    setExige(null);
    setAviso(null);
    if (!provaId) return;
    let atual = true;
    supabase.from('provas').select('exigir_codigo_aluno').eq('id', provaId).single().then(({ data, error }) => {
      if (!atual) return;
      if (error) setAviso({ texto: mensagem(error), erro: true });
      else setExige(!!data?.exigir_codigo_aluno);
    });
    return () => { atual = false; };
  }, [provaId]);

  const turmasDaProva = () => {
    const grupo = prova?.turma_id ? getTurmasDoGrupo(prova.turma_id) : [];
    const doGrupo = new Set((grupo.length ? grupo : prova?.turma_id ? [prova.turma_id] : turmas).map(chaveTurma));
    return turmas.map(chaveTurma).filter(t => doGrupo.has(t));
  };

  // Cria só os códigos que faltam; código já entregue não muda.
  const gerarFaltantes = async () => {
    const { error } = await supabase.rpc('prova_gerar_codigos_alunos');
    if (error) throw error;
  };

  const baixar = async () => {
    setOcupado('baixar'); setAviso(null);
    try {
      await gerarFaltantes();
      const { data: alunos, error } = await supabase
        .from('alunos').select('id, nome, turma_id, numero_chamada').in('turma_id', turmasDaProva());
      if (error) throw error;
      const codigos = new Map<string, string>();
      for (let de = 0; ; de += 1000) {
        const { data, error: e } = await supabase
          .from('aluno_codigos_prova').select('aluno_id, codigo').order('aluno_id').range(de, de + 999);
        if (e) throw e;
        data?.forEach(c => codigos.set(c.aluno_id, c.codigo));
        if (!data || data.length < 1000) break;
      }
      const folhas: TurmaCodigos[] = turmasDaProva().map(turma => ({
        turma,
        alunos: (alunos ?? [])
          .filter(a => a.turma_id === turma && codigos.has(a.id))
          .map(a => ({ numero: a.numero_chamada, nome: a.nome, codigo: codigos.get(a.id)! }))
          .sort((x, y) => x.numero - y.numero),
      })).filter(t => t.alunos.length > 0);
      if (folhas.length === 0) throw new Error('Nenhum aluno encontrado nas turmas desta prova.');
      await exportarCodigosAlunosWord(folhas);
      setAviso({ texto: `Arquivo baixado com os códigos de ${folhas.reduce((n, t) => n + t.alunos.length, 0)} alunos.` });
    } catch (e) {
      setAviso({ texto: mensagem(e), erro: true });
    }
    setOcupado(null);
  };

  const alternar = async () => {
    if (!prova || exige === null) return;
    const ligar = !exige;
    if (ligar && !window.confirm(`Exigir o código na prova "${prova.titulo}"?\n\nLigue só depois de entregar os códigos: quem não tiver o seu não consegue fazer nem enviar a prova.`)) return;
    setOcupado('exigir'); setAviso(null);
    try {
      if (ligar) await gerarFaltantes();
      const { data, error } = await supabase.from('provas')
        .update({ exigir_codigo_aluno: ligar }).eq('id', prova.id).select('id');
      if (error) throw error;
      if (!data?.length) throw new Error('Nada foi salvo. Faça login novamente e tente de novo.');
      setExige(ligar);
    } catch (e) {
      setAviso({ texto: mensagem(e), erro: true });
    }
    setOcupado(null);
  };

  if (provas.length === 0) return null;

  return (
    <section aria-labelledby="titulo-codigos" className="bg-surface rounded-3xl border border-outline-variant shadow-sm p-4 flex flex-col gap-3">
      <h3 id="titulo-codigos" className="text-sm font-bold text-on-surface flex items-center gap-2">
        <KeyRound className="w-4 h-4 text-primary" aria-hidden="true" /> Código pessoal do aluno
      </h3>
      <p className="text-xs text-on-surface-variant">
        Impede que um aluno faça a prova no nome de outro. Baixe, recorte, entregue e só então ligue a exigência.
      </p>
      <select aria-label="Prova" value={provaId} onChange={e => setProvaId(e.target.value)} disabled={!!ocupado}
        className="w-full min-h-11 bg-surface-container border border-outline-variant rounded-xl px-3 py-2 text-sm font-medium">
        {provas.map(p => <option key={p.id} value={p.id}>{p.titulo}</option>)}
      </select>
      {exige !== null && (
        <p role="status" className="text-xs font-bold text-on-surface">
          {exige ? 'Exigência ligada: só entra quem digitar o próprio código.' : 'Exigência desligada nesta prova.'}
        </p>
      )}
      <button type="button" onClick={baixar} disabled={!!ocupado || exige === null}
        className={exige ? PRINCIPAL : SECUNDARIO}>
        {ocupado === 'baixar' ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" aria-hidden="true" />}
        Baixar códigos para recortar (Word)
      </button>
      <button type="button" onClick={alternar} disabled={!!ocupado || exige === null}
        className={exige ? SECUNDARIO : PRINCIPAL}>
        {ocupado === 'exigir' ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" aria-hidden="true" />}
        {exige ? 'Parar de exigir o código' : 'Exigir código nesta prova'}
      </button>
      {aviso && (
        <p role={aviso.erro ? 'alert' : 'status'} className={aviso.erro
          ? 'text-xs font-semibold rounded-xl px-3 py-2 bg-error-container text-on-error-container'
          : 'text-xs font-semibold text-primary'}>{aviso.texto}</p>
      )}
    </section>
  );
}
