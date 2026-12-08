// Prazo e desconto por atraso de UMA avaliação impressa (mesmas peças de tela
// da Prova Online). Só aparece depois de sql/prova_impressa_prazo_atraso.sql.
import React, { useState } from 'react';
import { supabase } from '../../../data/supabase';
import { FAIXAS_PADRAO, isoParaLocalAcre, localAcreParaISO, type FaixaAtraso, type RegraAtraso } from '../../../domain/atrasoProva';
import { FormularioRegraAtraso, TabelaPrazos, erroNasFaixas } from '../RegraAtraso';
import type { Avaliacao } from './tiposCorretorProvas';

export function PrazoImpressa({ avaliacao, onSalvo }: { avaliacao: Avaliacao; onSalvo: (r: { prazo_integral: string | null; faixas_atraso: FaixaAtraso[] }) => void }) {
  const [prazo, setPrazo] = useState(() => isoParaLocalAcre(avaliacao.prazo_integral));
  const [faixas, setFaixas] = useState<FaixaAtraso[]>(() => avaliacao.faixas_atraso ?? FAIXAS_PADRAO);
  const [salvando, setSalvando] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);

  // Coluna ausente = SQL ainda não rodado.
  if (!('prazo_integral' in avaliacao)) return null;

  const regra: RegraAtraso = { prazo_integral: localAcreParaISO(prazo), faixas_atraso: faixas };
  const erro = prazo ? erroNasFaixas(faixas) : null;

  async function salvar() {
    setSalvando(true);
    setMsg(null);
    const novo = { prazo_integral: localAcreParaISO(prazo), faixas_atraso: faixas };
    const { data, error } = await supabase.from('avaliacoes').update(novo).eq('id', avaliacao.id).select('id');
    setSalvando(false);
    if (error || !data?.length) {
      setMsg({ ok: false, texto: 'Não salvou. Faça login novamente e tente de novo.' });
      return;
    }
    onSalvo(novo);
    setMsg({ ok: true, texto: 'Prazo salvo. Notas que já estão no Diário não mudam.' });
  }

  return (
    <details className="bg-surface border border-outline-variant rounded-2xl px-4 py-3">
      <summary className="cursor-pointer text-sm font-semibold text-on-surface py-1">
        {avaliacao.prazo_integral ? 'Prazo e desconto por atraso' : 'Definir prazo de entrega'}
      </summary>
      <div className="pt-3 space-y-3">
        <FormularioRegraAtraso prazo={prazo} faixas={faixas} onPrazo={setPrazo} onFaixas={setFaixas} />
        {!erro && <TabelaPrazos regra={regra} rotulo="Quando o aluno entrega" />}
        {erro && <p className="text-xs text-red-700">{erro}</p>}
        <button type="button" onClick={salvar} disabled={salvando || !!erro}
          className="w-full py-2.5 rounded-xl bg-primary text-on-primary text-sm font-semibold disabled:opacity-50">
          {salvando ? 'Salvando…' : 'Salvar prazo'}
        </button>
        {msg && <p role="status" className={`text-xs font-semibold ${msg.ok ? 'text-green-800' : 'text-red-700'}`}>{msg.texto}</p>}
      </div>
    </details>
  );
}
