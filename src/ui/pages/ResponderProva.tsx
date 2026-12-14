import React, { useState, useEffect } from 'react';
import { supabase } from '../../data/supabase';
import { getTurmasDoGrupo } from './ProvasOnline';
import { TabelaPrazos } from './RegraAtraso';
import {
  FaixaAtraso, MENSAGEM_PRAZO_ENCERRADO, notaEfetiva, prazoFinalPassou, temDesconto, formatarNota1,
} from '../../domain/atrasoProva';
import { bimestreDoTitulo, limiteBaseTentativas, tabelaInexistente } from '../../domain/tentativasProva';
import { Search, CheckCircle, Send, BookOpen, AlertCircle, ChevronLeft, ChevronRight, Brain, Loader } from 'lucide-react';
import { TURMAS_EF } from '../../domain/turmasEf';


interface SubItem {
  letra: string;
  enunciado: string;
}

interface Questao {
  id: string;
  enunciado: string;
  imagem_base64?: string | null;
  tipo: 'multipla_escolha' | 'dissertativa' | 'composta';
  opcoes: string[];
  resposta_correta: string;
  pontos: number;
  ordem: number;
  subitens?: SubItem[] | null;
}

interface Prova {
  id: string;
  titulo: string;
  descricao: string;
  turma_id: string;
  codigo: string;
  data_limite: string;
  texto_apoio: string | null;
  restringir_alunos?: boolean | null;
  prazo_integral?: string | null;
  faixas_atraso?: FaixaAtraso[] | null;
  exigir_codigo_aluno?: boolean | null;
}

// Resultado gravado pelo banco quando há desconto por atraso.
interface Desconto { notaCorrigida: number; percentual: number }

// Função ainda não criada no banco (migração de atraso não rodada).
const funcaoInexistente = (e: { code?: string } | null) => e?.code === 'PGRST202' || e?.code === '42883';

interface AlunoAutorizado { turma_id: string; numero_chamada: number; nome: string; }

interface CorrecaoDissertativa {
  questao_id: string;
  pontos_obtidos: number;
  pontos_total: number;
  percentual: number;
  justificativa: string;
}

const LETRAS = ['A', 'B', 'C', 'D', 'E'];
const NOTA_APROVACAO = 7;

async function corrigirDissertativaComIA(
  enunciado: string,
  resposta: string,
  pontos: number
): Promise<{ pontosObtidos: number; justificativa: string }> {
  try {
    const prompt = `Você é um professor de Educação Física do Ensino Fundamental corrigindo uma avaliação.

QUESTÃO (vale ${pontos} ponto${pontos !== 1 ? 's' : ''}):
${enunciado}

RESPOSTA DO ALUNO:
${resposta || '(sem resposta)'}

INSTRUÇÕES PARA CORREÇÃO:
- Avalie se a resposta tem relação com o tema da questão
- Respostas sem relação (ex: "não sei", "abc", textos aleatórios) = 0 pontos
- Respostas com relação parcial = pontuação proporcional
- Respostas completas e corretas = pontuação total
- Seja justo mas rigoroso quanto à relevância do conteúdo
- A nota máxima possível é ${pontos} ponto${pontos !== 1 ? 's' : ''}

Responda APENAS com JSON neste formato exato (sem markdown, sem explicações fora do JSON):
{"pontos": <número de 0 a ${pontos} com até 1 casa decimal>, "justificativa": "<frase curta explicando a nota, máximo 120 caracteres>"}`;

    const response = await fetch('/api/claude', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: 200,
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data?.error?.message || data?.error || `erro ${response.status}`);
    }
    const texto = data.content?.[0]?.text || '';
    if (!texto.trim()) throw new Error('resposta vazia da IA');
    // Tolera cercas ```json e frases extras ao redor do bloco, em vez de
    // exigir que a IA devolva o JSON perfeitamente puro (ela às vezes não devolve).
    const semCercas = texto.replace(/```json|```/gi, '').trim();
    const bloco = semCercas.match(/\{[\s\S]*\}/);
    const json = JSON.parse(bloco ? bloco[0] : semCercas);
    const pontosObtidos = Math.min(Math.max(parseFloat(json.pontos) || 0, 0), pontos);
    return { pontosObtidos, justificativa: json.justificativa || 'Corrigido automaticamente.' };
  } catch (e) {
    return { pontosObtidos: 0, justificativa: 'Erro na correção automática (' + (e as Error).message + '). Professor revisará.' };
  }
}

// Prova de uma turma só não tem grupo cadastrado.
function turmasDoGrupoOuUnica(id: string): string[] {
  const turmas = getTurmasDoGrupo(id);
  return turmas.length ? turmas : [id];
}

export function ResponderProva() {
  const [step, setStep] = useState<'codigo' | 'identificacao' | 'prova' | 'corrigindo' | 'resultado'>('codigo');
  // Link com o código já preenchido (ex.: /responder?codigo=ABC123), para o aluno
  // não precisar copiar/digitar. Só preenche o campo; quem envia é o aluno.
  const [codigo, setCodigo] = useState(() => {
    try {
      const c = new URLSearchParams(window.location.search).get('codigo') ?? '';
      return /^[A-Za-z0-9]{6}$/.test(c) ? c.toUpperCase() : '';
    } catch { return ''; }
  });
  const [prova, setProva] = useState<Prova | null>(null);
  // 4º Bimestre (2026): até 2 tentativas (vale a maior nota); quem gabaritar fica com 10,0.
  // Demais provas: até 3 tentativas e teto 9,5.
  const bimestreProva = prova ? bimestreDoTitulo(prova.titulo) : null;
  // O professor pode liberar tentativas extras para um aluno.
  const [tentativasExtras, setTentativasExtras] = useState(0);
  const MAX_TENTATIVAS: number = limiteBaseTentativas(bimestreProva) + tentativasExtras;
  const NOTA_MAXIMA_PROVA = bimestreProva === 4 ? 10 : 9.5;
  const [questoes, setQuestoes] = useState<Questao[]>([]);
  const [nome, setNome] = useState('');
  const [numero, setNumero] = useState('');
  const [turmaAluno, setTurmaAluno] = useState('');
  const [respostas, setRespostas] = useState<Record<string, string>>({});
  const [nota, setNota] = useState<number | null>(null);
  const [correcoesDissertativas, setCorrecoesDissertativas] = useState<CorrecaoDissertativa[]>([]);
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [questaoAtual, setQuestaoAtual] = useState(0);
  const [etapaCorrecao, setEtapaCorrecao] = useState('');
  const [textoApoioAberto, setTextoApoioAberto] = useState(true);
  const [tentativaAtual, setTentativaAtual] = useState<number | null>(null);
  const [verificandoTentativas, setVerificandoTentativas] = useState(false);
  // Quanto a nota vale se o aluno enviar agora (informado pelo servidor).
  const [percentualAgora, setPercentualAgora] = useState(100);
  const [desconto, setDesconto] = useState<Desconto | null>(null);

  // O nome vem sempre de uma lista: a da turma ou, na prova restrita, a liberada
  // pelo professor em "Alunos para a Prova". O aluno não digita nome nem número.
  const [alunosLista, setAlunosLista] = useState<AlunoAutorizado[]>([]);
  const [alunoEscolhido, setAlunoEscolhido] = useState('');
  const [codigoAluno, setCodigoAluno] = useState('');
  const restrita = !!prova?.restringir_alunos;
  const pedeCodigo = !!prova?.exigir_codigo_aluno;

  const turmasDisponiveis = !prova ? [] : restrita
    ? Array.from(new Set<string>(alunosLista.map(a => a.turma_id))).sort((x, y) => x.localeCompare(y, 'pt-BR', { numeric: true }))
    : turmasDoGrupoOuUnica(prova.turma_id);
  const alunosDaTurma = alunosLista
    .filter(a => a.turma_id === turmaAluno)
    .sort((x, y) => x.nome.localeCompare(y.nome, 'pt-BR'));

  // Verifica se uma questão está completamente respondida
  const questaoRespondida = (q: Questao): boolean => {
    if (q.tipo === 'composta' && q.subitens) {
      return q.subitens.every(s => !!respostas[`${q.id}_${s.letra}`]?.trim());
    }
    return !!respostas[q.id]?.trim();
  };

  const buscarProva = async () => {
    if (!codigo.trim()) { setErro('Digite o código da prova.'); return; }
    setLoading(true); setErro(null);
    try {
      const { data: provaData, error } = await supabase
        .from('provas').select('*')
        .eq('codigo', codigo.trim().toUpperCase()).single();
      if (error || !provaData) { setErro('Código inválido. Verifique com seu professor.'); setLoading(false); return; }
      if (provaData.data_limite && new Date(provaData.data_limite) < new Date()) {
        setErro('Esta prova já encerrou.'); setLoading(false); return;
      }
      const { data: questoesData } = await supabase
        .from('questoes').select('*')
        .eq('prova_id', provaData.id).order('ordem');
      let lista: AlunoAutorizado[] = [];
      if (provaData.restringir_alunos) {
        const { data: aut, error: eAut } = await supabase
          .from('prova_alunos_autorizados').select('turma_id, numero_chamada, nome').eq('prova_id', provaData.id);
        if (eAut) { setErro('Erro ao carregar a lista de alunos desta prova. Tente novamente.'); setLoading(false); return; }
        lista = aut || [];
      } else {
        const { data: turmaToda, error: eAlunos } = await supabase
          .from('alunos').select('turma_id, numero_chamada, nome').in('turma_id', turmasDoGrupoOuUnica(provaData.turma_id));
        if (eAlunos || !turmaToda?.length) { setErro('Erro ao carregar a lista de alunos desta prova. Tente novamente.'); setLoading(false); return; }
        lista = turmaToda;
      }
      setAlunosLista(lista);
      setAlunoEscolhido('');
      setCodigoAluno('');
      setNome('');
      setNumero('');
      setTurmaAluno('');
      setProva(provaData);
      setQuestoes(questoesData || []);
      setStep('identificacao');
    } catch (e) { setErro('Erro ao buscar prova. Tente novamente.'); }
    setLoading(false);
  };

  const iniciarProva = async () => {
    if (!prova) return;
    const escolhido = alunosDaTurma.find(a => String(a.numero_chamada) === alunoEscolhido);
    if (!turmaAluno) { setErro('Selecione sua turma.'); return; }
    if (!escolhido) { setErro('Escolha o seu nome na lista.'); return; }
    if (pedeCodigo && !codigoAluno) { setErro('Digite o seu código pessoal.'); return; }
    const nChamada = escolhido.numero_chamada;
    setNome(escolhido.nome);
    setNumero(String(nChamada));
    setErro(null);
    setVerificandoTentativas(true);
    try {
      if (pedeCodigo) {
        const { data: confere, error: eCodigo } = await supabase.rpc('prova_conferir_codigo', {
          p_turma: turmaAluno, p_numero: nChamada, p_codigo: codigoAluno,
        });
        if (eCodigo) throw eCodigo;
        if (!confere) {
          setErro('Código pessoal não confere. Confira sua turma e seu nome, ou peça o código ao professor.');
          setVerificandoTentativas(false);
          return;
        }
      }
      const { count, error } = await supabase
        .from('respostas')
        .select('id', { count: 'exact', head: true })
        .eq('prova_id', prova.id)
        .eq('turma_id', turmaAluno)
        .eq('aluno_numero', nChamada);
      if (error) throw error;
      const tentativasUsadas = count || 0;
      const { data: liberacao, error: eExtra } = await supabase
        .from('prova_tentativas_extras')
        .select('quantidade')
        .eq('prova_id', prova.id)
        .eq('turma_id', turmaAluno)
        .eq('aluno_numero', nChamada)
        .maybeSingle();
      if (eExtra && !tabelaInexistente(eExtra)) throw eExtra;
      const extras = liberacao?.quantidade || 0;
      setTentativasExtras(extras);
      const limite = limiteBaseTentativas(bimestreProva) + extras;
      if (tentativasUsadas >= limite) {
        setErro(`Você já utilizou suas ${limite} tentativas para esta prova. Fale com seu professor.`);
        setVerificandoTentativas(false);
        return;
      }
      // Prazo conferido no relógio do servidor, já considerando falta justificada.
      if (prova.prazo_integral) {
        const { data: situacao, error: ePrazo } = await supabase.rpc('prova_situacao_envio', {
          p_prova: prova.id, p_turma: turmaAluno, p_numero: nChamada,
        });
        if (ePrazo) throw ePrazo;
        if (!situacao?.permitido) {
          setErro(MENSAGEM_PRAZO_ENCERRADO);
          setVerificandoTentativas(false);
          return;
        }
        setPercentualAgora(Number(situacao.percentual));
      }
      // Limpa a tentativa anterior só depois de saber que pode começar outra.
      setRespostas({});
      setNota(null);
      setDesconto(null);
      setCorrecoesDissertativas([]);
      setQuestaoAtual(0);
      setEtapaCorrecao('');
      setTentativaAtual(tentativasUsadas + 1);
      setStep('prova');
    } catch (e) {
      setErro('Erro ao verificar tentativas e prazo. Tente novamente.');
    }
    setVerificandoTentativas(false);
  };

  const responder = (chave: string, resposta: string) =>
    setRespostas(prev => ({ ...prev, [chave]: resposta }));

  const enviarProva = async () => {
    if (!prova) return;
    const naoRespondidas = questoes.filter(q => !questaoRespondida(q));
    if (naoRespondidas.length > 0) {
      if (!confirm(`Você deixou ${naoRespondidas.length} questão(ões) sem resposta. Deseja enviar assim mesmo?`)) return;
    }
    setEnviando(true);

    // Registra no servidor o momento do envio ANTES da correção por IA, que
    // demora: quem envia às 23:59 não perde o prazo esperando a correção.
    const { data: envioId, error: eEnvio } = await supabase.rpc('prova_registrar_envio', {
      p_prova: prova.id, p_turma: turmaAluno, p_numero: numero ? parseInt(numero, 10) : null,
    });
    if (eEnvio && !funcaoInexistente(eEnvio)) {
      alert(eEnvio.message.includes('PRAZO_ENCERRADO')
        ? MENSAGEM_PRAZO_ENCERRADO
        : 'Não foi possível enviar. Confira a internet e toque em Enviar de novo. Suas respostas continuam na tela.');
      setEnviando(false);
      return;
    }
    setStep('corrigindo');

    let totalPontos = 0, pontosObtidos = 0;
    questoes.forEach(q => {
      if (q.tipo === 'multipla_escolha') {
        totalPontos += q.pontos;
        if (respostas[q.id] === q.resposta_correta) pontosObtidos += q.pontos;
      }
    });

    const corrigiveis = questoes.filter(q => q.tipo === 'dissertativa' || q.tipo === 'composta');
    const correcoes: CorrecaoDissertativa[] = [];
    let contCorrecao = 0;

    // Calcula total de itens a corrigir
    const totalItens = corrigiveis.reduce((acc, q) => {
      if (q.tipo === 'composta' && q.subitens) return acc + q.subitens.length;
      return acc + 1;
    }, 0);

    for (const q of corrigiveis) {
      if (q.tipo === 'composta' && q.subitens) {
        const ptsPorSub = q.pontos / q.subitens.length;
        totalPontos += q.pontos;
        for (const s of q.subitens) {
          contCorrecao++;
          setEtapaCorrecao(`Corrigindo item ${contCorrecao} de ${totalItens}...`);
          const chave = `${q.id}_${s.letra}`;
          const { pontosObtidos: pts, justificativa } = await corrigirDissertativaComIA(
            s.enunciado, respostas[chave] || '', ptsPorSub
          );
          pontosObtidos += pts;
          correcoes.push({
            questao_id: chave, pontos_obtidos: pts, pontos_total: ptsPorSub,
            percentual: ptsPorSub > 0 ? (pts / ptsPorSub) * 100 : 0, justificativa,
          });
        }
      } else {
        contCorrecao++;
        setEtapaCorrecao(`Corrigindo questão ${contCorrecao} de ${totalItens}...`);
        totalPontos += q.pontos;
        const { pontosObtidos: pts, justificativa } = await corrigirDissertativaComIA(
          q.enunciado, respostas[q.id] || '', q.pontos
        );
        pontosObtidos += pts;
        correcoes.push({
          questao_id: q.id, pontos_obtidos: pts, pontos_total: q.pontos,
          percentual: q.pontos > 0 ? (pts / q.pontos) * 100 : 0, justificativa,
        });
      }
    }

    setEtapaCorrecao('Calculando nota final...');
    const notaBruta = totalPontos > 0 ? (pontosObtidos / totalPontos) * 10 : null;
    const notaFinal = notaBruta !== null ? (notaBruta >= 10 ? NOTA_MAXIMA_PROVA : notaBruta) : null;

    const { data: salva, error: eSalvar } = await supabase.from('respostas').insert({
      prova_id: prova.id, aluno_nome: nome.trim(),
      aluno_numero: numero ? parseInt(numero) : null,
      turma_id: turmaAluno, respostas, nota: notaFinal,
      correcoes_dissertativas: correcoes,
      ...(envioId ? { envio_id: envioId } : {}),
      // Conferido e apagado pelo banco; não fica gravado.
      ...(pedeCodigo ? { codigo_aluno: codigoAluno } : {}),
    }).select('*').single();
    if (eSalvar || !salva) {
      alert(eSalvar?.message.includes('PRAZO_ENCERRADO')
        ? MENSAGEM_PRAZO_ENCERRADO
        : eSalvar?.message.includes('CODIGO_INVALIDO')
        ? 'Sua prova NÃO foi enviada: o código pessoal não confere. Chame o professor sem fechar esta tela.'
        : 'Sua prova NÃO foi enviada. Confira a internet e toque em Enviar de novo. Suas respostas continuam na tela.\n\n' + (eSalvar?.message || ''));
      setEnviando(false);
      setStep('prova');
      return;
    }
    // Leva a nota pra tela Notas do professor automaticamente. Roda no
    // servidor (nunca no navegador do aluno) pra ninguém conseguir forjar
    // a própria nota — se falhar ou não estiver configurado ainda, não
    // afeta o aluno: a resposta dele já está salva acima de qualquer jeito.
    if (numero) {
      fetch('/api/sincronizar-nota-online', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prova_id: prova.id, turma_id: turmaAluno, aluno_numero: parseInt(numero) }),
      }).catch(() => { /* melhor esforço, não bloqueia o aluno */ });
    }

    setCorrecoesDissertativas(correcoes);
    setDesconto(temDesconto(salva) && notaFinal !== null
      ? { notaCorrigida: notaFinal, percentual: Number(salva.percentual_aplicado) }
      : null);
    setNota(notaEfetiva(salva));
    setEnviando(false);
    setStep('resultado');
  };

  const respondidas = questoes.filter(q => questaoRespondida(q)).length;
  const progresso = questoes.length > 0 ? (respondidas / questoes.length) * 100 : 0;
  const q = questoes[questaoAtual];

  // ── CÓDIGO ───────────────────────────────────────────────────────────────
  if (step === 'codigo') return (
    <div className="min-h-screen flex flex-col items-center justify-center p-5"
      style={{ background: 'linear-gradient(160deg, #EAFBF3 0%, #CDF3DE 55%, #A9EAC8 100%)' }}>
      <img src="/Logo_IOP.png" alt="IOP" className="w-20 h-20 rounded-full border-4 border-white mb-5 object-cover shadow-xl" />
      <h1 className="text-[#053B20] text-3xl font-black mb-1 text-center">Portal do Aluno</h1>
      <p className="text-[#0B7A3D]/60 text-base mb-8 text-center">Instituto Odilon Pratagi</p>

      <div className="w-full max-w-sm flex flex-col gap-4">
        <div className="bg-white rounded-3xl p-6 shadow-2xl flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#E3F8EC] flex items-center justify-center shrink-0">
              <BookOpen className="w-5 h-5 text-[#0B7A3D]" />
            </div>
            <div>
              <p className="font-black text-gray-900 text-base">Fazer Avaliação</p>
              <p className="text-gray-400 text-xs">Digite o código da prova</p>
            </div>
          </div>
          <input value={codigo} onChange={e => setCodigo(e.target.value.toUpperCase())}
            placeholder="ABC123" maxLength={6}
            onKeyDown={e => e.key === 'Enter' && buscarProva()}
            className="w-full border-2 border-gray-200 rounded-2xl px-4 py-4 text-gray-800 placeholder-gray-300 text-2xl font-mono font-black text-center outline-none focus:border-[#0B7A3D] tracking-[0.4em] transition-all" />
          {erro && step === 'codigo' && (
            <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
              <p className="text-red-600 text-sm font-medium">{erro}</p>
            </div>
          )}
          <button onClick={buscarProva} disabled={loading}
            className="w-full py-4 rounded-2xl font-black text-white text-lg flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50"
            style={{ background: 'linear-gradient(135deg, #0B7A3D, #149951)' }}>
            <Search className="w-5 h-5" />
            {loading ? 'Buscando...' : 'Entrar na Avaliação'}
          </button>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex-1 h-px bg-[#0B7A3D]/15" />
          <span className="text-[#0B7A3D]/50 text-sm font-bold">ou</span>
          <div className="flex-1 h-px bg-[#0B7A3D]/15" />
        </div>

        <ConsultarPortal />
      </div>
    </div>
  );

  // ── IDENTIFICAÇÃO ────────────────────────────────────────────────────────
  if (step === 'identificacao' && prova) return (
    <div className="min-h-screen flex flex-col p-5"
      style={{ background: 'linear-gradient(160deg, #EAFBF3 0%, #CDF3DE 55%, #A9EAC8 100%)' }}>
      <div className="flex items-center gap-3 mb-5 pt-2">
        <img src="/Logo_IOP.png" alt="IOP" className="w-10 h-10 rounded-full border-2 border-white object-cover" />
        <p className="text-[#053B20] font-bold text-base">Instituto Odilon Pratagi</p>
      </div>

      <div className="bg-white/70 border border-white rounded-2xl p-5 mb-4 text-[#0B2E1B]">
        <p className="text-[#0B7A3D] text-xs font-black uppercase tracking-widest mb-1">✓ Avaliação encontrada</p>
        <h2 className="font-black text-xl mb-1">{prova.titulo}</h2>
        {prova.descricao && <p className="text-[#0B2E1B]/60 text-sm mb-2">{prova.descricao}</p>}
        <div className="flex gap-2 flex-wrap">
          <span className="bg-white border border-[#BEEBD1] text-[#0B7A3D] px-3 py-1 rounded-full text-sm font-bold">{questoes.length} questões</span>
        </div>
      </div>

      {prova.prazo_integral && (
        <section className="bg-white rounded-2xl p-5 mb-4 shadow-sm flex flex-col gap-3">
          <h3 className="text-gray-800 font-black text-base">Prazo de entrega</h3>
          <TabelaPrazos regra={prova} />
          <p className="text-gray-500 text-xs leading-snug">
            Horário do Acre. Com desconto, a nota é arredondada para cima, de 0,5 em 0,5.
            Faltou com atestado ou justificativa aceita pela escola? Procure o professor.
          </p>
          {prazoFinalPassou(prova) && (
            <p role="alert" className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-red-700 text-sm font-bold">
              {MENSAGEM_PRAZO_ENCERRADO}
            </p>
          )}
        </section>
      )}

      <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-4 mb-4 flex items-start gap-2.5">
        <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
        <p className="text-amber-800 text-sm font-bold leading-snug">
          {MAX_TENTATIVAS === 1
            ? 'Atenção: você tem apenas UMA tentativa para realizar esta prova. Depois de enviar, não será possível refazer. Quem acertar todas as questões fica com nota 10,0.'
            : <>Atenção: você tem direito a no máximo {MAX_TENTATIVAS} tentativas para realizar esta prova.
          Vale a sua nota mais alta entre elas — refazer nunca piora sua nota.{bimestreProva === 4 ? ' Quem acertar todas as questões fica com nota 10,0.' : ''}</>}
        </p>
      </div>

      <div className="bg-white rounded-2xl p-5 shadow-xl flex flex-col gap-4">
        <h3 className="text-gray-800 font-black text-lg">Sua identificação</h3>
        <div role="group" aria-labelledby="rotulo-turma">
          <p id="rotulo-turma" className="text-gray-500 text-xs font-black uppercase tracking-wider mb-1.5">Sua turma</p>
          <div className="grid grid-cols-4 gap-2">
            {turmasDisponiveis.map(t => (
              <button key={t} type="button" aria-pressed={turmaAluno === t}
                onClick={() => { setTurmaAluno(t); setAlunoEscolhido(''); setNumero(''); setCodigoAluno(''); setErro(null); }}
                className={`py-2.5 rounded-xl text-sm font-black border-2 transition-all ${
                  turmaAluno === t ? 'bg-[#0B7A3D] border-[#0B7A3D] text-white' : 'bg-white border-gray-200 text-gray-600 hover:border-[#8DE8B0]'
                }`}>
                {t}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label htmlFor="aluno-nome" className="text-gray-500 text-xs font-black uppercase tracking-wider mb-1.5 block">Seu nome (nº e nome)</label>
          <select id="aluno-nome" value={alunoEscolhido} disabled={!turmaAluno}
            onChange={e => { setAlunoEscolhido(e.target.value); setNumero(e.target.value); setCodigoAluno(''); setErro(null); }}
            className="w-full border-2 border-gray-200 rounded-xl px-4 py-3 text-gray-800 text-base outline-none focus:border-[#0B7A3D] transition-all bg-white disabled:bg-gray-50 disabled:text-gray-500">
            <option value="">{turmaAluno ? 'Escolha seu nome…' : 'Escolha a turma primeiro'}</option>
            {alunosDaTurma.map(a => <option key={a.numero_chamada} value={String(a.numero_chamada)}>{a.numero_chamada} · {a.nome}</option>)}
          </select>
          {/* O select corta nomes longos no celular: repete o escolhido por inteiro. */}
          {alunosDaTurma.some(a => String(a.numero_chamada) === alunoEscolhido) ? (
            <p aria-live="polite" className="text-[#0B7A3D] text-sm font-bold mt-1.5 leading-snug">
              Você é: {alunosDaTurma.find(a => String(a.numero_chamada) === alunoEscolhido)!.nome} · nº {alunoEscolhido} · {turmaAluno}
            </p>
          ) : (
            <p className="text-gray-500 text-xs mt-1.5">
              {restrita ? 'Só aparecem os alunos liberados pelo professor para esta prova.' : 'Não achou seu nome? Fale com o professor.'}
            </p>
          )}
        </div>
        {pedeCodigo && (
          <div>
            <label htmlFor="aluno-codigo" className="text-gray-500 text-xs font-black uppercase tracking-wider mb-1.5 block">Seu código pessoal</label>
            <input id="aluno-codigo" value={codigoAluno} maxLength={5}
              onChange={e => setCodigoAluno(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
              onKeyDown={e => e.key === 'Enter' && iniciarProva()}
              autoComplete="off" autoCapitalize="characters" spellCheck={false}
              className="w-full border-2 border-gray-200 rounded-xl px-4 py-3 text-gray-800 text-xl font-mono font-black text-center tracking-[0.3em] outline-none focus:border-[#0B7A3D] transition-all" />
            <p className="text-gray-500 text-xs mt-1.5">São 5 letras e números, entregues pelo professor. Não passe para ninguém.</p>
          </div>
        )}
        {erro && <p role="alert" className="text-red-600 text-sm font-medium">{erro}</p>}
        <button onClick={iniciarProva} disabled={verificandoTentativas}
          className="w-full py-4 rounded-2xl font-black text-white text-lg transition-all active:scale-95 disabled:opacity-50"
          style={{ background: 'linear-gradient(135deg, #0B7A3D, #149951)' }}>
          {verificandoTentativas ? 'Verificando tentativas...' : 'Iniciar Avaliação →'}
        </button>
      </div>
    </div>
  );

  // ── CORRIGINDO ───────────────────────────────────────────────────────────
  if (step === 'corrigindo') return (
    <div className="min-h-screen flex items-center justify-center p-5 bg-background">
      <div className="w-full max-w-sm text-center bg-white rounded-3xl p-8 shadow-xl border border-gray-100">
        <div className="w-20 h-20 rounded-full bg-[#E3F8EC] border-4 border-[#BEEBD1] flex items-center justify-center mx-auto mb-4">
          <Brain className="w-10 h-10 text-[#0B7A3D] animate-pulse" />
        </div>
        <h2 className="text-gray-800 font-black text-xl mb-2">Corrigindo sua prova...</h2>
        <p className="text-gray-400 text-sm mb-5">A IA está avaliando suas respostas dissertativas.</p>
        <div className="bg-[#E3F8EC] border border-[#BEEBD1] rounded-xl px-4 py-3 flex items-center gap-2">
          <Loader className="w-4 h-4 text-[#0B7A3D] animate-spin shrink-0" />
          <p className="text-[#0B7A3D] text-sm font-medium text-left">{etapaCorrecao || 'Iniciando...'}</p>
        </div>
      </div>
    </div>
  );

  // ── PROVA ────────────────────────────────────────────────────────────────
  if (step === 'prova' && q) return (
    <div className="min-h-screen flex flex-col bg-background">
      <header className="bg-white border-b border-gray-200 sticky top-0 z-40 shadow-sm">
        <div className="h-1.5 bg-gray-100">
          <div className="h-full bg-[#0B7A3D] transition-all duration-500" style={{ width: `${progresso}%` }} />
        </div>
        <div className="flex items-center justify-between px-4 py-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <img src="/Logo_IOP.png" alt="IOP" className="w-8 h-8 rounded-full border border-gray-200 object-cover shrink-0" />
            <div className="min-w-0">
              <p className="text-gray-800 font-black text-sm leading-tight truncate">{prova?.titulo}</p>
              <p className="text-gray-400 text-xs truncate">{nome} · Turma {turmaAluno}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 ml-2">
            {tentativaAtual && (
              <span className="bg-amber-100 text-amber-700 border border-amber-300 text-[11px] font-black px-2 py-1 rounded-full whitespace-nowrap"
                title={MAX_TENTATIVAS === 1 ? 'Tentativa única' : `Vale a sua nota mais alta entre as ${MAX_TENTATIVAS} tentativas`}>
                {MAX_TENTATIVAS === 1 ? 'Tentativa única' : `Tentativa ${tentativaAtual}/${MAX_TENTATIVAS}`}
              </span>
            )}
            <span className="text-xs text-gray-400 font-semibold hidden sm:block">
              <span className="text-[#0B7A3D] font-black">{respondidas}</span>/{questoes.length}
            </span>
          </div>
        </div>
      </header>

      <div className="flex flex-1">
        <aside className="hidden lg:flex flex-col bg-white border-r-2 border-gray-100 w-72 shrink-0 sticky top-[57px] h-[calc(100vh-57px)] overflow-y-auto">
          <div className="p-6 flex flex-col gap-6 h-full">
            <div>
              <p className="text-gray-400 text-xs font-black uppercase tracking-widest mb-3">Questões</p>
              <div className="grid grid-cols-5 gap-2">
                {questoes.map((qq, i) => (
                  <button key={qq.id} onClick={() => setQuestaoAtual(i)}
                    className={`w-10 h-10 rounded-xl text-sm font-black transition-all ${
                      i === questaoAtual ? 'bg-[#0B7A3D] text-white scale-110 shadow-md shadow-emerald-200'
                        : questaoRespondida(qq) ? 'bg-green-100 border-2 border-green-400 text-green-700'
                        : 'bg-gray-100 border-2 border-gray-200 text-gray-500 hover:bg-[#E3F8EC] hover:border-[#8DE8B0]'
                    }`}>
                    {i + 1}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-auto">
              <button onClick={enviarProva} disabled={enviando}
                className="w-full py-4 rounded-2xl font-black text-white text-base flex items-center justify-center gap-2 hover:brightness-110 disabled:opacity-50 shadow-lg shadow-emerald-200"
                style={{ background: 'linear-gradient(135deg, #0B7A3D, #149951)' }}>
                <Send className="w-5 h-5" />
                {enviando ? 'Enviando...' : 'Enviar Prova'}
              </button>
            </div>
          </div>
        </aside>

        <main className="flex-1 flex flex-col pb-28">
          {percentualAgora < 100 && (
            <p className="mx-4 lg:mx-8 mt-3 bg-amber-50 border border-amber-300 rounded-xl px-4 py-2.5 text-amber-900 text-sm font-bold">
              Prova com atraso: se enviar agora, a nota vale {percentualAgora}%.
            </p>
          )}
          <div className="lg:hidden flex items-center justify-between px-4 pt-4 pb-2">
            <span className="text-xs text-gray-400 font-semibold">
              Questão <span className="text-[#0B7A3D] font-black text-sm">{questaoAtual + 1}</span> de {questoes.length}
            </span>
            <span className={`text-xs font-black px-2.5 py-1 rounded-full ${
              q.tipo === 'multipla_escolha' ? 'bg-[#E3F8EC] text-[#0B7A3D]'
              : q.tipo === 'composta' ? 'bg-orange-100 text-orange-700'
              : 'bg-purple-100 text-purple-700'
            }`}>
              {q.tipo === 'multipla_escolha' ? 'Múltipla Escolha' : q.tipo === 'composta' ? 'Composta' : 'Dissertativa'}
            </span>
          </div>

          {prova?.texto_apoio && (
            <div className="mx-4 lg:mx-8 lg:mt-6 mt-3 bg-amber-50 border border-amber-200 rounded-2xl overflow-hidden">
              <button onClick={() => setTextoApoioAberto(v => !v)}
                className="w-full flex items-center justify-between px-4 py-3 lg:px-6 lg:py-4 text-left">
                <span className="flex items-center gap-2 text-amber-800 font-black text-sm lg:text-base">
                  <BookOpen className="w-4 h-4 lg:w-5 lg:h-5 shrink-0" /> Texto de Apoio
                </span>
                <span className="text-amber-600 text-xs font-bold shrink-0">{textoApoioAberto ? 'Ocultar' : 'Mostrar'}</span>
              </button>
              {textoApoioAberto && (
                <div className="px-4 pb-4 lg:px-6 lg:pb-5">
                  <p className="text-gray-700 text-sm lg:text-base leading-relaxed whitespace-pre-line">{prova.texto_apoio}</p>
                </div>
              )}
            </div>
          )}

          <div className="mx-4 lg:mx-8 lg:mt-6 bg-white rounded-2xl shadow-sm border border-gray-100 p-5 lg:p-10 flex flex-col gap-5">
            <div className="bg-gray-50 border-2 border-[#8DE8B0] rounded-xl px-4 py-4 lg:px-6 lg:py-5">
              <p className="text-gray-800 text-base lg:text-2xl font-medium leading-relaxed whitespace-pre-line">{q.enunciado}</p>
            </div>

            {q.imagem_base64 && (
              <div className="rounded-xl overflow-hidden border border-gray-100">
                <img src={q.imagem_base64} alt="Imagem da questão" className="w-full max-h-56 object-contain bg-gray-50" />
              </div>
            )}

            {/* Múltipla Escolha */}
            {q.tipo === 'multipla_escolha' && (
              <div className="flex flex-col gap-2.5">
                {q.opcoes.map((op, i) => (
                  <button key={i} onClick={() => responder(q.id, String(i))}
                    className={`flex items-center gap-3 px-4 py-3 lg:px-6 lg:py-4 rounded-xl text-left transition-all border-2 ${
                      respostas[q.id] === String(i)
                        ? 'bg-[#0B7A3D] border-[#0B7A3D] shadow-md shadow-emerald-200'
                        : 'bg-white border-gray-200 hover:border-[#8DE8B0] hover:bg-[#E3F8EC] active:bg-[#E3F8EC]'
                    }`}>
                    <span className={`w-9 h-9 lg:w-11 lg:h-11 rounded-lg border-2 flex items-center justify-center shrink-0 font-black text-base transition-all ${
                      respostas[q.id] === String(i) ? 'border-white/40 bg-white/20 text-white' : 'border-gray-300 text-gray-500 bg-gray-50'
                    }`}>
                      {LETRAS[i]}
                    </span>
                    <span className={`text-base lg:text-lg font-medium transition-colors leading-snug ${
                      respostas[q.id] === String(i) ? 'text-white' : 'text-gray-700'
                    }`}>{op}</span>
                    {respostas[q.id] === String(i) && <CheckCircle className="w-5 h-5 text-white ml-auto shrink-0" />}
                  </button>
                ))}
              </div>
            )}

            {/* Dissertativa simples */}
            {q.tipo === 'dissertativa' && (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-1.5 text-purple-600 text-xs font-bold">
                  <Brain className="w-3.5 h-3.5" />
                  <span>Corrigida automaticamente por IA</span>
                </div>
                <textarea value={respostas[q.id] || ''} onChange={e => responder(q.id, e.target.value)}
                  placeholder="Digite sua resposta aqui..." rows={5}
                  className="w-full border-2 border-gray-200 rounded-xl px-4 py-3 text-gray-800 text-base placeholder-gray-300 outline-none focus:border-purple-400 transition-all resize-none" />
              </div>
            )}

            {/* Composta com sub-itens */}
            {q.tipo === 'composta' && q.subitens && (
              <div className="flex flex-col gap-4">
                <div className="flex items-center gap-1.5 text-orange-600 text-xs font-bold">
                  <Brain className="w-3.5 h-3.5" />
                  <span>Responda cada sub-item — corrigidos por IA</span>
                </div>
                {q.subitens.map(s => {
                  const chave = `${q.id}_${s.letra}`;
                  return (
                    <div key={chave} className="flex flex-col gap-2 bg-orange-50 border border-orange-200 rounded-xl p-4">
                      <p className="text-sm font-bold text-orange-800">{s.letra}) {s.enunciado}</p>
                      <textarea
                        value={respostas[chave] || ''}
                        onChange={e => responder(chave, e.target.value)}
                        placeholder={`Sua resposta para o item ${s.letra}...`}
                        rows={3}
                        className="w-full border-2 border-orange-200 rounded-xl px-3 py-2.5 text-gray-800 text-sm placeholder-gray-400 outline-none focus:border-orange-400 transition-all resize-none bg-white"
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </main>
      </div>

      <div className="fixed bottom-0 left-0 right-0 bg-white border-t border-gray-200 px-4 py-3 flex items-center gap-3 z-40 shadow-lg">
        <button onClick={() => setQuestaoAtual(i => Math.max(0, i - 1))}
          disabled={questaoAtual === 0}
          className="flex items-center gap-1.5 px-4 py-3 rounded-xl bg-gray-100 text-gray-600 font-black text-sm hover:bg-gray-200 disabled:opacity-30 transition-all">
          <ChevronLeft className="w-4 h-4" /> Anterior
        </button>

        <div className="flex-1 flex gap-1.5 overflow-x-auto scrollbar-none">
          {questoes.map((qq, i) => (
            <button key={qq.id} onClick={() => setQuestaoAtual(i)}
              ref={i === questaoAtual ? (el => el?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' })) : undefined}
              className={`w-8 h-8 rounded-lg text-xs font-black shrink-0 transition-all border ${
                i === questaoAtual ? 'bg-[#0B7A3D] border-[#0B7A3D] text-white'
                  : questaoRespondida(qq) ? 'bg-green-100 border-green-400 text-green-700'
                  : 'bg-gray-100 border-gray-200 text-gray-500'
              }`}>
              {i + 1}
            </button>
          ))}
        </div>

        {questaoAtual < questoes.length - 1 ? (
          <button onClick={() => setQuestaoAtual(i => Math.min(questoes.length - 1, i + 1))}
            className="flex items-center gap-1.5 px-4 py-3 rounded-xl font-black text-white text-sm transition-all"
            style={{ background: 'linear-gradient(135deg, #0B7A3D, #149951)' }}>
            Próxima <ChevronRight className="w-4 h-4" />
          </button>
        ) : (
          <button onClick={enviarProva} disabled={enviando}
            className="flex items-center gap-1.5 px-4 py-3 rounded-xl font-black text-white text-sm disabled:opacity-50 transition-all"
            style={{ background: 'linear-gradient(135deg, #0B7A3D, #149951)' }}>
            <Send className="w-4 h-4" />
            {enviando ? 'Enviando...' : 'Enviar'}
          </button>
        )}
      </div>
    </div>
  );

  // ── RESULTADO ────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-background p-4 lg:p-8 flex items-start lg:items-center justify-center">
      <div className="w-full max-w-lg flex flex-col gap-4 pt-4 lg:pt-0">
        <div className="bg-white rounded-3xl shadow-xl border border-gray-100 p-7 text-center">
          <div className={`w-24 h-24 rounded-full flex items-center justify-center mx-auto mb-5 ${
            nota !== null && nota >= NOTA_APROVACAO ? 'bg-green-100 border-4 border-green-300' : 'bg-red-100 border-4 border-red-300'
          }`}>
            <CheckCircle className={`w-14 h-14 ${nota !== null && nota >= NOTA_APROVACAO ? 'text-green-500' : 'text-red-500'}`} />
          </div>

          <p className="text-gray-400 text-base mb-1">Avaliação enviada com sucesso!</p>
          <h2 className="text-gray-800 font-black text-2xl mb-1">{nome}</h2>
          <p className="text-gray-500 text-base mb-6">
            Turma {turmaAluno} · {prova?.titulo}
            {tentativaAtual && MAX_TENTATIVAS > 1 ? ` · Tentativa ${tentativaAtual}/${MAX_TENTATIVAS}` : ''}
          </p>

          {nota !== null && (
            <div className={`rounded-2xl p-7 mb-5 border-2 ${nota >= NOTA_APROVACAO ? 'bg-green-50 border-green-200' : 'bg-red-50 border-red-200'}`}>
              <p className="text-gray-500 text-base mb-2">Nota final</p>
              <p className={`text-8xl font-black mb-3 ${nota >= NOTA_APROVACAO ? 'text-green-600' : 'text-red-600'}`}>
                {nota.toFixed(1)}
              </p>
              <div className="h-3 bg-gray-200 rounded-full overflow-hidden mb-3">
                <div className={`h-full rounded-full ${nota >= NOTA_APROVACAO ? 'bg-green-500' : 'bg-red-500'}`}
                  style={{ width: `${nota * 10}%` }} />
              </div>
              {desconto && (
                <div className="bg-amber-50 border border-amber-300 rounded-xl px-4 py-3 mb-3 text-amber-900 text-sm">
                  <p className="font-black">Entregue com atraso: a nota vale {desconto.percentual}%</p>
                  <p>Nota da correção: {formatarNota1(desconto.notaCorrigida)}</p>
                  <p>Nota final com desconto: {formatarNota1(nota)}</p>
                </div>
              )}
              <p className={`text-lg font-black ${nota >= NOTA_APROVACAO ? 'text-green-600' : 'text-red-600'}`}>
                {nota >= NOTA_MAXIMA_PROVA ? '🏆 Nota máxima! Parabéns!'
                  : nota >= NOTA_APROVACAO ? '✓ Aprovado'
                  : (tentativaAtual !== null && tentativaAtual < MAX_TENTATIVAS ? '⚠ Abaixo de 7,0 (nota para aprovação) — você pode refazer' : '⚠ Abaixo de 7,0 (nota para aprovação)')}
              </p>
            </div>
          )}

          {tentativaAtual && (
            <p className="text-xs text-gray-400 mb-4">
              {MAX_TENTATIVAS === 1
                ? 'Tentativa única — esta é a sua nota final desta prova.'
                : tentativaAtual < MAX_TENTATIVAS
                ? `Tentativa ${tentativaAtual}/${MAX_TENTATIVAS} — vale a maior nota entre elas. Você ainda pode refazer com o mesmo código pra tentar melhorar, sem risco de perder essa nota.`
                : `Tentativa ${tentativaAtual}/${MAX_TENTATIVAS} — essa foi sua última tentativa. Vale a maior nota entre as ${MAX_TENTATIVAS}.`}
            </p>
          )}

          {tentativaAtual !== null && tentativaAtual < MAX_TENTATIVAS && (
            <button onClick={iniciarProva} disabled={verificandoTentativas}
              className="w-full mb-4 py-3.5 rounded-xl font-black text-white text-base disabled:opacity-50 transition-all"
              style={{ background: 'linear-gradient(135deg, #0B7A3D, #149951)' }}>
              {verificandoTentativas
                ? 'Verificando tentativas...'
                : tentativaAtual === 1 ? 'Segunda tentativa'
                : tentativaAtual === 2 && MAX_TENTATIVAS === 3 ? 'Terceira, última tentativa' : 'Fazer mais uma tentativa'}
            </button>
          )}

          {erro && <p role="alert" className="text-red-600 text-sm font-medium mb-4">{erro}</p>}

          <div className="flex items-center justify-center gap-4 text-gray-400 text-sm">
            <span>📝 {questoes.length} questões</span>
            <span>·</span>
            <span>✓ {respondidas} respondidas</span>
          </div>
        </div>

        {correcoesDissertativas.length > 0 && (
          <div className="bg-white rounded-3xl shadow-sm border border-gray-100 p-6 flex flex-col gap-4">
            <div className="flex items-center gap-2">
              <Brain className="w-5 h-5 text-purple-600" />
              <h3 className="text-gray-800 font-black text-lg">Correção por IA</h3>
            </div>
            {correcoesDissertativas.map((c, i) => {
              // Tenta encontrar a questão ou sub-item
              const questao = questoes.find(q => q.id === c.questao_id);
              const subItemMatch = c.questao_id.match(/^(.+)_([a-e])$/);
              const questaoComposta = subItemMatch ? questoes.find(q => q.id === subItemMatch[1]) : null;
              const subItem = questaoComposta?.subitens?.find(s => s.letra === subItemMatch?.[2]);
              const label = subItem ? `${questaoComposta?.enunciado?.substring(0, 40)}... (${subItem.letra})` : questao?.enunciado?.substring(0, 60) + '...';

              return (
                <div key={i} className={`rounded-2xl p-4 border-2 ${
                  c.percentual >= 70 ? 'bg-green-50 border-green-200'
                    : c.percentual >= 40 ? 'bg-yellow-50 border-yellow-200'
                    : 'bg-red-50 border-red-200'
                }`}>
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-gray-600 text-sm font-black">{label}</p>
                    <span className={`font-black text-base ${
                      c.percentual >= 70 ? 'text-green-600' : c.percentual >= 40 ? 'text-yellow-600' : 'text-red-600'
                    }`}>{c.pontos_obtidos.toFixed(1)}/{c.pontos_total} pts</span>
                  </div>
                  <div className="h-2 bg-gray-200 rounded-full overflow-hidden mb-2">
                    <div className={`h-full rounded-full ${
                      c.percentual >= 70 ? 'bg-green-500' : c.percentual >= 40 ? 'bg-yellow-500' : 'bg-red-500'
                    }`} style={{ width: `${c.percentual}%` }} />
                  </div>
                  <p className="text-gray-600 text-sm italic">💬 {c.justificativa}</p>
                </div>
              );
            })}
          </div>
        )}

        <div className="bg-[#E3F8EC] border-2 border-[#BEEBD1] rounded-2xl p-4">
          <p className="text-[#0B7A3D] text-sm font-medium text-center">
            Seu professor vai revisar a correção e pode ajustar sua nota final.
          </p>
        </div>
      </div>
    </div>
  );
}

const TODAS_TURMAS = TURMAS_EF;

function ConsultarPortal() {
  const [nome, setNome] = useState('');
  const [turma, setTurma] = useState('');
  const [codigoPessoal, setCodigoPessoal] = useState('');
  const [buscando, setBuscando] = useState(false);
  const [erro, setErro] = useState('');

  const buscar = async () => {
    if (!nome.trim()) { setErro('Digite seu nome completo.'); return; }
    if (!turma) { setErro('Selecione sua turma.'); return; }
    if (!codigoPessoal.trim()) { setErro('Digite o seu código pessoal.'); return; }
    setBuscando(true); setErro('');
    try {
      const { data: token, error } = await supabase.rpc('portal_token_por_codigo', {
        p_turma: turma, p_nome: nome.trim(), p_codigo: codigoPessoal,
      });
      if (error) throw error;
      if (!token) {
        setErro('Não encontrei. Confira seu nome completo, sua turma e o código pessoal (peça ao professor).');
        setBuscando(false);
        return;
      }
      window.location.href = `/aluno/${token}`;
    } catch (e: any) {
      setErro('Erro ao buscar. Tente novamente.');
      setBuscando(false);
    }
  };

  return (
    <div className="bg-white rounded-3xl p-6 shadow-2xl flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-green-100 flex items-center justify-center shrink-0">
          <CheckCircle className="w-5 h-5 text-green-600" />
        </div>
        <div>
          <p className="font-black text-gray-900 text-base">Consultar Notas e Frequência</p>
          <p className="text-gray-400 text-xs">Digite seu nome e selecione sua turma</p>
        </div>
      </div>

      <input
        value={nome}
        onChange={e => setNome(e.target.value)}
        placeholder="Seu nome completo"
        className="w-full border-2 border-gray-200 rounded-2xl px-4 py-3 text-gray-800 text-base outline-none focus:border-green-500 transition-all"
      />

      <div>
        <p className="text-xs font-bold text-gray-500 mb-2 uppercase tracking-wide">Sua turma</p>
        <div className="grid grid-cols-5 gap-1.5">
          {TODAS_TURMAS.map(t => (
            <button key={t} onClick={() => setTurma(t)}
              className={`py-2 rounded-xl text-xs font-black transition-all border-2 ${
                turma === t ? 'bg-green-600 border-green-600 text-white' : 'bg-white border-gray-200 text-gray-600 hover:border-green-300'
              }`}>
              {t}
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="text-xs font-bold text-gray-500 mb-2 uppercase tracking-wide">Seu código pessoal</p>
        <input
          value={codigoPessoal}
          onChange={e => setCodigoPessoal(e.target.value.toUpperCase())}
          maxLength={5}
          autoCapitalize="characters"
          autoComplete="off"
          placeholder="5 letras e números"
          className="w-full border-2 border-gray-200 rounded-2xl px-4 py-3 text-gray-800 text-base tracking-[0.3em] text-center font-bold outline-none focus:border-green-500 transition-all"
        />
        <p className="text-[11px] text-gray-400 mt-1">Entregue pelo professor. Não passe para ninguém.</p>
      </div>

      {erro && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
          <p className="text-red-600 text-sm font-medium">{erro}</p>
        </div>
      )}

      <button onClick={buscar} disabled={buscando}
        className="w-full py-4 rounded-2xl font-black text-white text-lg flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50 bg-green-600 hover:bg-green-700">
        {buscando ? <Loader className="w-5 h-5 animate-spin" /> : <Search className="w-5 h-5" />}
        {buscando ? 'Buscando...' : 'Acessar Meu Portal'}
      </button>
    </div>
  );
}
