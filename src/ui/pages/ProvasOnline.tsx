import { fetchAutenticado } from '../../utils/fetchAutenticado';
import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '../../data/supabase';
import { turmasDaSerie, turmasDasSeries } from '../../domain/turmasEf';
import {
  Plus, Trash2, Eye, Copy, CheckCircle, X,
  FileText, Users, Upload, Image as ImageIcon,
  BookOpen, AlertCircle, Share2, Edit2, Save, Brain, Clock,
} from 'lucide-react';
import mammoth from 'mammoth';
import { FormularioRegraAtraso, TabelaPrazos, erroNasFaixas } from './RegraAtraso';
import { FaltaSemEnvio, FaltaJustificada } from './FaltaSemEnvio';
import { TentativaExtra } from './TentativaExtra';
import { bimestreDoTitulo, limiteBaseTentativas, tabelaInexistente } from '../../domain/tentativasProva';
import {
  FAIXAS_PADRAO, FaixaAtraso, dataDoServidor, entregueComAtraso, formatarDataAcre, formatarHoraAcre,
  formatarNota1, isoParaLocalAcre, localAcreParaISO, notaEfetiva, temDesconto,
} from '../../domain/atrasoProva';

interface SubItem {
  letra: string;
  enunciado: string;
}

interface Questao {
  id: string;
  enunciado: string;
  imagem?: string | null;
  tipo: 'multipla_escolha' | 'dissertativa' | 'composta';
  opcoes: string[];
  resposta_correta: string;
  pontos: number;
  subitens?: SubItem[];
}

interface QuestaoCompleta {
  id: string;
  prova_id: string;
  enunciado: string;
  tipo: 'multipla_escolha' | 'dissertativa' | 'composta';
  opcoes: string[] | null;
  resposta_correta: string | null;
  pontos: number;
  ordem: number;
  subitens?: SubItem[] | null;
}

interface Resposta {
  id: string;
  prova_id: string;
  aluno_nome: string;
  aluno_numero: number | null;
  turma_id: string;
  nota: number | null;
  enviado_em: string;
  respostas: Record<string, string>;
  correcoes_dissertativas: CorrecaoItem[];
  // Preenchidos pelo banco nas provas com prazo (vazios = sem desconto).
  dias_atraso?: number | null;
  percentual_aplicado?: number | null;
  nota_final?: number | null;
}

interface CorrecaoItem {
  questao_id: string;
  pontos_obtidos: number;
  pontos_total: number;
  percentual: number;
  justificativa: string;
}

interface Prova {
  id: string;
  titulo: string;
  descricao: string;
  turma_id: string;
  codigo: string;
  data_limite: string;
  criado_em: string;
  texto_apoio?: string | null;
  prazo_integral?: string | null;
  faixas_atraso?: FaixaAtraso[] | null;
}

const MIGRACAO_PENDENTE = 'Rode no Supabase o arquivo sql/prova_online_prazo_atraso.sql para usar prazo e descontos.';

const MIGRACAO_TENTATIVAS = 'Rode no Supabase o arquivo sql/prova_online_tentativas_extras.sql para liberar tentativas.';

const GRUPOS = [
  { id: '6-7', label: '7º Ano', turmas: turmasDaSerie('7') },
  { id: '8',   label: '8º Ano',      turmas: turmasDaSerie('8') },
  { id: '9',   label: '9º Ano',      turmas: turmasDaSerie('9') },
  { id: '8-9', label: '8º e 9º Ano', turmas: turmasDasSeries(['8', '9']) },
];

export function getTurmasDoGrupo(grupoId: string): string[] {
  return GRUPOS.find(g => g.id === grupoId)?.turmas || [];
}

export function getLabelGrupo(grupoId: string): string {
  return GRUPOS.find(g => g.id === grupoId)?.label || grupoId;
}

const LETRAS = ['A','B','C','D','E'];

function gerarCodigo() {
  return Math.random().toString(36).substring(2, 8).toUpperCase();
}

function limparLinha(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/\*+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectarQuestao(linha: string): number | null {
  let m = linha.match(/^quest[aã]o\s+(\d+)\s*[-\u2013\u2014]/i);
  if (m) return parseInt(m[1]);
  m = linha.match(/^quest[aã]o\s*[-\u2013\u2014]\s*(\d+)/i);
  if (m) return parseInt(m[1]);
  m = linha.match(/^(\d+)\s*[.)]\s*\S/);
  if (m) return parseInt(m[1]);
  return null;
}

function extrairEnunciado(linha: string): string {
  return linha
    .replace(/^quest[aã]o\s+\d+\s*[-\u2013\u2014]\s*/i, '')
    .replace(/^quest[aã]o\s*[-\u2013\u2014]\s*\d+\s*/i, '')
    .replace(/^(\d+)\s*[.)]\s*/i, '')
    .replace(/^\s*[-\u2013\u2014\s]*(discursiva|dissertativa)\s*[-\u2013\u2014]?\s*/i, '')
    .trim();
}

async function parsearDocx(file: File): Promise<{ questoes: Questao[]; titulo: string }> {
  const arrayBuffer = await file.arrayBuffer();
  const imagensMap: Record<string, string> = {};

  const resultHtml = await mammoth.convertToHtml(
    { arrayBuffer },
    {
      convertImage: mammoth.images.imgElement(async (image) => {
        const base64 = await image.read("base64");
        const src = `data:${image.contentType};base64,${base64}`;
        const imgId = `img_${Object.keys(imagensMap).length}`;
        imagensMap[imgId] = src;
        return { src: imgId };
      }),
    }
  );

  const questoes: Questao[] = [];
  let titulo = file.name.replace(/\.(docx|doc)$/i, '');

  const htmlLinhas = resultHtml.value
    .replace(/<\/p>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);

  let questaoAtual: Questao | null = null;
  let tituloCandidato: string[] = [];
  let encontrouPrimeiraQuestao = false;

  for (let i = 0; i < htmlLinhas.length; i++) {
    const linhaHtml = htmlLinhas[i];

    const matchImg = linhaHtml.match(/src="(img_\d+)"/);
    if (matchImg && imagensMap[matchImg[1]]) {
      if (questaoAtual && !questaoAtual.imagem) {
        questaoAtual.imagem = imagensMap[matchImg[1]];
      }
      continue;
    }

    const linha = limparLinha(linhaHtml);
    if (!linha) continue;
    if (/^gabarito/i.test(linha)) continue;

    const numQuestao = detectarQuestao(linha);
    if (numQuestao !== null) {
      if (!encontrouPrimeiraQuestao) {
        titulo = tituloCandidato.join(' ').substring(0, 100) || titulo;
        encontrouPrimeiraQuestao = true;
      }
      if (questaoAtual) questoes.push(questaoAtual);
      const enunciado = extrairEnunciado(linha);
      const eDiscursiva = /discursiva|dissertativa/i.test(linha);
      questaoAtual = {
        id: Math.random().toString(36).substring(2),
        enunciado,
        imagem: null,
        tipo: eDiscursiva ? 'dissertativa' : 'multipla_escolha',
        opcoes: [],
        resposta_correta: '',
        pontos: 1,
        subitens: [],
      };
      continue;
    }

    if (!questaoAtual) {
      if (!encontrouPrimeiraQuestao) tituloCandidato.push(linha);
      continue;
    }

    // Detecta alternativa/sub-item: letra a-e (maiúscula ou minúscula) seguida de ) ou .
    // Usamos subitens como acumulador temporário — o pós-processamento decide o tipo
    const matchOpcao = linha.match(/^([A-Ea-e])\s*[.)]\s*(.+)$/);
    if (matchOpcao) {
      if (!questaoAtual.subitens) questaoAtual.subitens = [];
      questaoAtual.subitens.push({
        letra: matchOpcao[1].toLowerCase(),
        enunciado: matchOpcao[2].trim(),
      });
      continue;
    }

    // Continuação do enunciado (só adiciona se ainda não há opções/subitens)
    if ((questaoAtual.subitens || []).length === 0) {
      questaoAtual.enunciado += (questaoAtual.enunciado ? ' ' : '') + linha;
    }
  }

  if (questaoAtual) questoes.push(questaoAtual);

  // Pós-processamento: decide tipo com base na quantidade de alternativas
  questoes.forEach(q => {
    const itens = q.subitens || [];

    if (q.tipo === 'dissertativa') {
      // Mantém dissertativa, ignora itens
      q.subitens = [];
      return;
    }

    if (itens.length >= 3) {
      // 3 ou mais alternativas → múltipla escolha
      q.tipo = 'multipla_escolha';
      q.opcoes = itens.map(s => s.enunciado);
      q.subitens = [];
      q.pontos = 1;
    } else if (itens.length >= 1) {
      // 1 ou 2 alternativas → composta
      q.tipo = 'composta';
      q.opcoes = [];
      q.subitens = itens;
      q.pontos = itens.length;
    } else {
      // Nenhuma alternativa → dissertativa
      q.tipo = 'dissertativa';
      q.subitens = [];
      q.pontos = 1;
    }
  });

  return { questoes, titulo };
}

export function ProvasOnline() {
  const [tab, setTab] = useState<'lista' | 'criar' | 'resultados'>('lista');
  const [provas, setProvas] = useState<Prova[]>([]);
  const [loading, setLoading] = useState(false);
  const [copiado, setCopiado] = useState<string | null>(null);
  const [compartilhado, setCompartilhado] = useState<string | null>(null);
  const [titulo, setTitulo] = useState('');
  const [descricao, setDescricao] = useState('');
  const [grupo, setGrupo] = useState<string>(GRUPOS[0].id);
  const [dataLimite, setDataLimite] = useState('');
  const [questoes, setQuestoes] = useState<Questao[]>([]);
  const [salvando, setSalvando] = useState(false);
  const [sucesso, setSucesso] = useState(false);
  const [importando, setImportando] = useState(false);
  const [erroImport, setErroImport] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [provaResultados, setProvaResultados] = useState<Prova | null>(null);
  // Edição do texto de apoio de uma prova já publicada
  const [editandoTextoId, setEditandoTextoId] = useState<string | null>(null);
  const [textoEdit, setTextoEdit] = useState('');
  const [resumindoTexto, setResumindoTexto] = useState(false);
  const [salvandoTexto, setSalvandoTexto] = useState(false);
  const [erroTexto, setErroTexto] = useState('');
  const [resultados, setResultados] = useState<Resposta[]>([]);
  const [questoesProva, setQuestoesProva] = useState<QuestaoCompleta[]>([]);
  const [respostaCorrigir, setRespostaCorrigir] = useState<Resposta | null>(null);
  const [notasManual, setNotasManual] = useState<Record<string, string>>({});
  const [salvandoCorrecao, setSalvandoCorrecao] = useState(false);
  // Prazo e descontos: prova nova e edição de uma prova publicada.
  const [novoPrazo, setNovoPrazo] = useState('');
  const [novasFaixas, setNovasFaixas] = useState<FaixaAtraso[]>(FAIXAS_PADRAO);
  const [editandoRegraId, setEditandoRegraId] = useState<string | null>(null);
  const [prazoEdit, setPrazoEdit] = useState('');
  const [faixasEdit, setFaixasEdit] = useState<FaixaAtraso[]>(FAIXAS_PADRAO);
  const [salvandoRegra, setSalvandoRegra] = useState(false);
  const [erroRegra, setErroRegra] = useState('');
  const [faltas, setFaltas] = useState<FaltaJustificada[]>([]);
  const [salvandoFalta, setSalvandoFalta] = useState(false);
  // Tentativas extras liberadas, por "turma|número".
  const [extras, setExtras] = useState<Record<string, number>>({});
  const [salvandoExtra, setSalvandoExtra] = useState(false);
  const [avisoFalta, setAvisoFalta] = useState('');

  useEffect(() => { carregarProvas(); }, []);

  // Link vindo de Avaliações > Resultados (?prova=<id>): abre direto os resultados da prova.
  useEffect(() => {
    const provaId = new URLSearchParams(window.location.search).get('prova');
    if (!provaId) return;
    supabase.from('provas').select('*').eq('id', provaId).single().then(({ data }) => {
      if (data) verResultados(data as Prova);
    });
  }, []);

  const carregarProvas = async () => {
    setLoading(true);
    const { data } = await supabase.from('provas').select('*').order('criado_em', { ascending: false });
    setProvas(data || []);
    setLoading(false);
  };

  const abrirEditorTexto = (prova: Prova) => {
    setEditandoTextoId(prova.id); setTextoEdit(prova.texto_apoio || ''); setErroTexto('');
  };

  // Resume o texto atual com a IA, mantendo a informação necessária para
  // responder cada questão da prova (lê as questões e o gabarito do banco).
  const resumirTexto = async (prova: Prova) => {
    if (!textoEdit.trim()) { setErroTexto('Não há texto para resumir. Escreva ou cole um texto primeiro.'); return; }
    setResumindoTexto(true); setErroTexto('');
    try {
      const { data: qs, error } = await supabase.from('questoes').select('*').eq('prova_id', prova.id).order('ordem');
      if (error) throw error;
      const lista = (qs || []).map((q: any) => {
        if (q.tipo === 'multipla_escolha' && Array.isArray(q.opcoes)) {
          const certa = q.resposta_correta != null ? q.opcoes[Number(q.resposta_correta)] : '';
          return `Questão ${q.ordem}: ${q.enunciado}
   Resposta correta: ${certa || '(não definida)'}`;
        }
        return `Questão ${q.ordem} (discursiva): ${q.enunciado}`;
      }).join('\n');
      const resp = await fetchAutenticado('/api/claude', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'claude-sonnet-4-6', max_tokens: 2000, messages: [{ role: 'user', content:
          `Resuma o TEXTO DE APOIO abaixo, deixando-o cerca de metade do tamanho, SEM perder nenhuma informação necessária para responder as questões listadas (inclusive as ideias que o aluno precisa para as discursivas).

Questões e respostas corretas:
${lista}

TEXTO ATUAL:
${textoEdit}

Regras: mantenha um parágrafo curto por assunto, na mesma ordem; mantenha os termos técnicos e as regras exatamente corretos; não invente informações nem acrescente nada que contradiga as respostas corretas; corte exemplos, repetições e frases de enchimento; não use asteriscos, marcadores nem formatação markdown; não cite número de questão nem letra de alternativa. Responda APENAS com o texto resumido.` }] }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data?.error?.message || data?.error || `A IA respondeu com erro ${resp.status}.`);
      const novo = (data.content?.[0]?.text || '').trim();
      if (!novo) throw new Error('A IA devolveu uma resposta vazia.');
      setTextoEdit(novo);
    } catch (e: any) {
      setErroTexto('Erro ao resumir: ' + (e.message || e));
    } finally {
      setResumindoTexto(false);
    }
  };

  // Grava o texto na prova online e, se ela veio de uma Avaliação, na avaliação também.
  const salvarTexto = async (prova: Prova) => {
    setSalvandoTexto(true); setErroTexto('');
    const novo = textoEdit.trim() || null;
    const { error } = await supabase.from('provas').update({ texto_apoio: novo }).eq('id', prova.id);
    if (error) { setErroTexto('Erro ao salvar: ' + error.message); setSalvandoTexto(false); return; }
    await supabase.from('avaliacoes').update({ texto_apoio: novo }).eq('prova_online_id', prova.id);
    setProvas(prev => prev.map(p => p.id === prova.id ? { ...p, texto_apoio: novo } : p));
    setEditandoTextoId(null); setSalvandoTexto(false);
  };

  const adicionarQuestao = (tipo: 'multipla_escolha' | 'dissertativa' | 'composta') => {
    setQuestoes(prev => [...prev, {
      id: Math.random().toString(36).substring(2),
      enunciado: '', imagem: null, tipo,
      opcoes: tipo === 'multipla_escolha' ? ['', '', '', ''] : [],
      resposta_correta: '', pontos: tipo === 'composta' ? 2 : 1,
      subitens: tipo === 'composta' ? [{ letra: 'a', enunciado: '' }, { letra: 'b', enunciado: '' }] : [],
    }]);
  };

  const atualizarQuestao = (id: string, campo: string, valor: any) =>
    setQuestoes(prev => prev.map(q => q.id === id ? { ...q, [campo]: valor } : q));

  const atualizarOpcao = (qId: string, idx: number, valor: string) =>
    setQuestoes(prev => prev.map(q => {
      if (q.id !== qId) return q;
      const novasOpcoes = [...q.opcoes]; novasOpcoes[idx] = valor;
      return { ...q, opcoes: novasOpcoes };
    }));

  const atualizarSubItem = (qId: string, idx: number, valor: string) =>
    setQuestoes(prev => prev.map(q => {
      if (q.id !== qId) return q;
      const novos = [...(q.subitens || [])];
      novos[idx] = { ...novos[idx], enunciado: valor };
      return { ...q, subitens: novos };
    }));

  const adicionarSubItem = (qId: string) =>
    setQuestoes(prev => prev.map(q => {
      if (q.id !== qId) return q;
      const novos = [...(q.subitens || [])];
      const letras = ['a','b','c','d','e'];
      const proxLetra = letras[novos.length] || String.fromCharCode(97 + novos.length);
      novos.push({ letra: proxLetra, enunciado: '' });
      return { ...q, subitens: novos, pontos: novos.length };
    }));

  const removerSubItem = (qId: string, idx: number) =>
    setQuestoes(prev => prev.map(q => {
      if (q.id !== qId) return q;
      const novos = (q.subitens || []).filter((_, i) => i !== idx);
      return { ...q, subitens: novos, pontos: Math.max(1, novos.length) };
    }));

  const removerQuestao = (id: string) => setQuestoes(prev => prev.filter(q => q.id !== id));

  const adicionarOpcao = (qId: string) =>
    setQuestoes(prev => prev.map(q =>
      q.id !== qId || q.opcoes.length >= 5 ? q : { ...q, opcoes: [...q.opcoes, ''] }
    ));

  const removerOpcao = (qId: string, idx: number) =>
    setQuestoes(prev => prev.map(q => {
      if (q.id !== qId) return q;
      const novasOpcoes = q.opcoes.filter((_, i) => i !== idx);
      const gabarito = q.resposta_correta === String(idx) ? ''
        : parseInt(q.resposta_correta) > idx ? String(parseInt(q.resposta_correta) - 1)
        : q.resposta_correta;
      return { ...q, opcoes: novasOpcoes, resposta_correta: gabarito };
    }));

  const handleImagemEnunciado = (qId: string, file: File) => {
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = e => atualizarQuestao(qId, 'imagem', e.target?.result as string);
    reader.readAsDataURL(file);
  };

  const handleImportarWord = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.match(/\.(docx|doc)$/i)) { setErroImport('Selecione um arquivo .docx ou .doc'); return; }
    setImportando(true); setErroImport('');
    try {
      const { questoes: novasQuestoes, titulo: tituloDetectado } = await parsearDocx(file);
      if (novasQuestoes.length === 0) {
        setErroImport('Nenhuma questão encontrada. Verifique o formato do arquivo.');
        setImportando(false); return;
      }
      if (!titulo && tituloDetectado) setTitulo(tituloDetectado);
      setQuestoes(prev => [...prev, ...novasQuestoes]);
    } catch (err: any) {
      setErroImport('Erro ao ler o arquivo: ' + (err.message || 'formato inválido'));
    }
    setImportando(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const salvarProva = async () => {
    if (!titulo.trim()) { alert('Preencha o título da prova.'); return; }
    if (!grupo) { alert('Selecione o grupo de turmas.'); return; }
    if (questoes.length === 0) { alert('Adicione pelo menos uma questão.'); return; }
    const semGabarito = questoes.filter(q => q.tipo === 'multipla_escolha' && q.resposta_correta === '');
    if (semGabarito.length > 0) {
      if (!confirm(`${semGabarito.length} questão(ões) sem gabarito. Deseja publicar mesmo assim?`)) return;
    }
    const erroFaixas = novoPrazo ? erroNasFaixas(novasFaixas) : null;
    if (erroFaixas) { alert(erroFaixas); return; }
    setSalvando(true);
    try {
      const codigo = gerarCodigo();
      const { data: prova, error } = await supabase.from('provas').insert({
        titulo: titulo.trim(), descricao: descricao.trim(),
        turma_id: grupo, codigo, data_limite: dataLimite || null,
        ...(novoPrazo ? { prazo_integral: localAcreParaISO(novoPrazo), faixas_atraso: novasFaixas } : {}),
      }).select().single();
      if (error) throw error;
      // Prova nova exige o código pessoal do aluno: garante que todos tenham um (melhor esforço).
      void supabase.rpc('prova_gerar_codigos_alunos');
      const questoesInsert = questoes.map((q, i) => ({
        prova_id: prova.id, enunciado: q.enunciado.trim(),
        imagem_base64: q.imagem || null, tipo: q.tipo,
        opcoes: q.tipo === 'multipla_escolha' ? q.opcoes : null,
        resposta_correta: q.tipo === 'multipla_escolha' ? q.resposta_correta : null,
        pontos: q.pontos, ordem: i + 1,
        subitens: q.tipo === 'composta' ? q.subitens : null,
      }));
      const { error: errQ } = await supabase.from('questoes').insert(questoesInsert);
      if (errQ) throw errQ;
      setSucesso(true);
      setTimeout(() => {
        setSucesso(false); setTitulo(''); setDescricao('');
        setGrupo(GRUPOS[0].id); setDataLimite(''); setQuestoes([]);
        setNovoPrazo(''); setNovasFaixas(FAIXAS_PADRAO);
        setTab('lista'); carregarProvas();
      }, 2500);
    } catch (e: any) { alert('Erro ao salvar: ' + e.message); }
    setSalvando(false);
  };

  const copiarCodigo = (codigo: string) => {
    navigator.clipboard.writeText(codigo);
    setCopiado(codigo);
    setTimeout(() => setCopiado(null), 2000);
  };

  const compartilharProva = (prova: Prova) => {
    const baseUrl = window.location.origin;
    const labelGrupo = getLabelGrupo(prova.turma_id);
    const texto =
      `📝 *${prova.titulo}*\n🏫 ${labelGrupo}\n\n` +
      `Acesse:\n${baseUrl}/responder\n\n` +
      `🔑 Código da prova: *${prova.codigo}*\n\n🪪 Na tela seguinte, escolha sua turma e seu nome e digite o *seu código pessoal* (entregue pelo professor). Não passe o seu código para ninguém.\n\n_Instituto Odilon Pratagi_`;
    navigator.clipboard.writeText(texto);
    setCompartilhado(prova.id);
    setTimeout(() => setCompartilhado(null), 3000);
  };

  const abrirEditorRegra = (prova: Prova) => {
    setEditandoRegraId(prova.id);
    setPrazoEdit(isoParaLocalAcre(prova.prazo_integral));
    setFaixasEdit(prova.faixas_atraso ?? FAIXAS_PADRAO);
    setErroRegra('');
  };

  const salvarRegra = async (prova: Prova) => {
    const erroFaixas = prazoEdit ? erroNasFaixas(faixasEdit) : null;
    if (erroFaixas) { setErroRegra(erroFaixas); return; }
    setSalvandoRegra(true); setErroRegra('');
    const regra = { prazo_integral: localAcreParaISO(prazoEdit), faixas_atraso: faixasEdit };
    const { data, error } = await supabase.from('provas').update(regra).eq('id', prova.id).select('id');
    setSalvandoRegra(false);
    if (error || !data?.length) {
      setErroRegra(error?.code === 'PGRST204' ? MIGRACAO_PENDENTE
        : 'Erro ao salvar: ' + (error?.message || 'faça login novamente e tente de novo.'));
      return;
    }
    setProvas(prev => prev.map(p => p.id === prova.id ? { ...p, ...regra } : p));
    setEditandoRegraId(null);
  };

  const carregarRespostas = async (provaId: string) => {
    const { data, error } = await supabase.from('respostas').select('*').eq('prova_id', provaId).order('enviado_em', { ascending: false });
    if (error) { alert('Erro ao carregar os resultados: ' + error.message); return; }
    setResultados((data || []) as Resposta[]);
  };

  const carregarFaltas = async (provaId: string) => {
    const { data, error } = await supabase.from('prova_faltas_justificadas')
      .select('turma_id, aluno_numero, aluno_nome').eq('prova_id', provaId).order('turma_id').order('aluno_nome');
    // Sem a migração a tabela não existe: os resultados continuam funcionando.
    setFaltas(error ? [] : (data || []) as FaltaJustificada[]);
  };

  const carregarExtras = async (provaId: string) => {
    const { data, error } = await supabase.from('prova_tentativas_extras')
      .select('turma_id, aluno_numero, quantidade').eq('prova_id', provaId);
    if (error && !tabelaInexistente(error)) alert('Erro ao carregar as tentativas liberadas: ' + error.message);
    setExtras(Object.fromEntries((data || []).map(x => [`${x.turma_id}|${x.aluno_numero}`, x.quantidade])));
  };

  // Define quantas tentativas além do limite o aluno tem (0 = nenhuma).
  const alterarExtra = async (turma_id: string, aluno_numero: number, nome: string, quantidade: number) => {
    if (!provaResultados) return;
    const liberando = quantidade > (extras[`${turma_id}|${aluno_numero}`] || 0);
    if (liberando && !confirm(`Liberar mais 1 tentativa para ${nome} (nº ${aluno_numero}, turma ${turma_id})? Vale a maior nota.`)) return;
    setSalvandoExtra(true); setAvisoFalta('');
    const chave = { prova_id: provaResultados.id, turma_id, aluno_numero };
    const { data, error } = quantidade > 0
      ? await supabase.from('prova_tentativas_extras')
        .upsert({ ...chave, quantidade, atualizado_em: new Date().toISOString() }, { onConflict: 'prova_id,turma_id,aluno_numero' })
        .select('turma_id')
      : await supabase.from('prova_tentativas_extras').delete().match(chave).select('turma_id');
    if (error || !data?.length) {
      alert(tabelaInexistente(error) ? MIGRACAO_TENTATIVAS
        : 'Nada foi salvo: ' + (error?.message || 'faça login novamente e tente de novo.'));
    } else {
      await carregarExtras(provaResultados.id);
      setAvisoFalta(liberando
        ? `Tentativa liberada para ${nome}. É só entrar de novo com o código ${provaResultados.codigo}.`
        : `Tentativa extra de ${nome} cancelada.`);
    }
    setSalvandoExtra(false);
  };

  const verResultados = async (prova: Prova) => {
    setProvaResultados(prova);
    setResultados([]); setFaltas([]); setExtras({}); setAvisoFalta('');
    const [, , , { data: qs }] = await Promise.all([
      carregarRespostas(prova.id),
      carregarFaltas(prova.id),
      carregarExtras(prova.id),
      supabase.from('questoes').select('*').eq('prova_id', prova.id).order('ordem'),
    ]);
    setQuestoesProva((qs || []) as QuestaoCompleta[]);
    setTab('resultados');
  };

  // Marca/desmarca a falta justificada. O banco recalcula as tentativas; depois
  // a nota é reenviada para o Diário (que nunca rebaixa uma nota maior).
  const alterarFalta = async (
    aluno: { turma_id: string; aluno_numero: number; aluno_nome: string | null },
    marcar: boolean, temEnvio: boolean,
  ) => {
    if (!provaResultados) return;
    const nome = aluno.aluno_nome || `nº ${aluno.aluno_numero}`;
    if (!marcar && !confirm(`Desmarcar a falta justificada de ${nome}? O desconto por atraso volta a valer.`)) return;
    setSalvandoFalta(true); setAvisoFalta('');
    const chave = { prova_id: provaResultados.id, turma_id: aluno.turma_id, aluno_numero: aluno.aluno_numero };
    const { data, error } = marcar
      ? await supabase.from('prova_faltas_justificadas').insert({ ...chave, aluno_nome: aluno.aluno_nome }).select('turma_id')
      : await supabase.from('prova_faltas_justificadas').delete().match(chave).select('turma_id');
    if (error || !data?.length) {
      setSalvandoFalta(false);
      alert(error?.code === 'PGRST205' || error?.code === '42P01' ? MIGRACAO_PENDENTE
        : 'Nada foi salvo: ' + (error?.message || 'faça login novamente e tente de novo.'));
      return;
    }
    await Promise.all([carregarRespostas(provaResultados.id), carregarFaltas(provaResultados.id)]);
    let aviso = marcar
      ? `Falta justificada marcada para ${nome}: a nota vale 100%.`
      : `Falta justificada desmarcada para ${nome}.`;
    if (temEnvio) {
      try {
        const r = await fetch('/api/sincronizar-nota-online', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(chave),
        });
        const j = await r.json();
        if (!j.ok) throw new Error(j.motivo || j.error || 'sem resposta');
        aviso += ` Nota no Diário: ${formatarNota1(Number(j.nota))}.`;
        if (!marcar) aviso += ' O Diário mantém a maior nota; se precisar baixar, edite na tela Notas.';
      } catch (e: any) {
        aviso += ` Atenção: o Diário não foi atualizado (${e.message}). Confira na tela Notas.`;
      }
    }
    setAvisoFalta(aviso);
    setSalvandoFalta(false);
  };

  const deletarProva = async (id: string) => {
    if (!confirm('Deletar esta prova e todos os resultados?')) return;
    await supabase.from('provas').delete().eq('id', id);
    carregarProvas();
  };

  const abrirCorrecaoManual = (resposta: Resposta) => {
    const corrigiveis = questoesProva.filter(q => q.tipo === 'dissertativa' || q.tipo === 'composta');
    const notasIniciais: Record<string, string> = {};
    corrigiveis.forEach(q => {
      if (q.tipo === 'composta' && q.subitens) {
        q.subitens.forEach(s => {
          const chave = `${q.id}_${s.letra}`;
          const corr = resposta.correcoes_dissertativas?.find(c => c.questao_id === chave);
          notasIniciais[chave] = corr ? String(corr.pontos_obtidos) : '0';
        });
      } else {
        const corr = resposta.correcoes_dissertativas?.find(c => c.questao_id === q.id);
        notasIniciais[q.id] = corr ? String(corr.pontos_obtidos) : '0';
      }
    });
    setNotasManual(notasIniciais);
    setRespostaCorrigir(resposta);
  };

  const salvarCorrecaoManual = async () => {
    if (!respostaCorrigir || !provaResultados) return;
    setSalvandoCorrecao(true);
    try {
      const objetivas = questoesProva.filter(q => q.tipo === 'multipla_escolha');
      let pontosObj = 0, totalObj = 0;
      objetivas.forEach(q => {
        totalObj += q.pontos;
        if (respostaCorrigir.respostas?.[q.id] === q.resposta_correta) pontosObj += q.pontos;
      });
      const corrigiveis = questoesProva.filter(q => q.tipo === 'dissertativa' || q.tipo === 'composta');
      let pontosDisser = 0, totalDisser = 0;
      const novasCorrecoes: CorrecaoItem[] = [];
      corrigiveis.forEach(q => {
        if (q.tipo === 'composta' && q.subitens) {
          const ptsPorSubitem = q.pontos / q.subitens.length;
          q.subitens.forEach(s => {
            const chave = `${q.id}_${s.letra}`;
            const pts = Math.min(Math.max(parseFloat(notasManual[chave] || '0'), 0), ptsPorSubitem);
            pontosDisser += pts; totalDisser += ptsPorSubitem;
            novasCorrecoes.push({ questao_id: chave, pontos_obtidos: pts, pontos_total: ptsPorSubitem,
              percentual: ptsPorSubitem > 0 ? (pts / ptsPorSubitem) * 100 : 0, justificativa: 'Corrigido manualmente pelo professor.' });
          });
        } else {
          const pts = Math.min(Math.max(parseFloat(notasManual[q.id] || '0'), 0), q.pontos);
          pontosDisser += pts; totalDisser += q.pontos;
          novasCorrecoes.push({ questao_id: q.id, pontos_obtidos: pts, pontos_total: q.pontos,
            percentual: q.pontos > 0 ? (pts / q.pontos) * 100 : 0, justificativa: 'Corrigido manualmente pelo professor.' });
        }
      });
      const totalPontos = totalObj + totalDisser;
      const pontosTotal = pontosObj + pontosDisser;
      const novaNota = totalPontos > 0 ? parseFloat(((pontosTotal / totalPontos) * 10).toFixed(1)) : 0;
      // 4º Bimestre: gabarito completo vale 10,0 e de 9,7 a 9,9 a nota é mantida
      // (vira 10,0 em Notas). Demais casos: teto 9,5.
      const gabaritou = totalPontos > 0 && pontosTotal >= totalPontos - 1e-9;
      const quartoBim = /4\s*[º°o]?\s*bim/i.test(provaResultados.titulo);
      const tetoProva = quartoBim ? 10 : 9.5;
      const notaFinal = gabaritou ? tetoProva : quartoBim && novaNota >= 9.7 ? novaNota : Math.min(novaNota, 9.5);
      // O banco recalcula a nota final (com o desconto) e devolve a linha.
      const { data: salva, error } = await supabase.from('respostas').update({ nota: notaFinal, correcoes_dissertativas: novasCorrecoes })
        .eq('id', respostaCorrigir.id).select('*').single();
      if (error) throw error;
      setResultados(prev => prev.map(r => r.id === respostaCorrigir.id ? salva as Resposta : r));
      alert(temDesconto(salva)
        ? `Correção salva! Nota corrigida: ${formatarNota1(notaFinal)} · com atraso vale ${salva.percentual_aplicado}% · nota final: ${formatarNota1(notaEfetiva(salva))}`
        : `Correção salva! Nova nota: ${formatarNota1(notaFinal)}`);
      setRespostaCorrigir(null);
    } catch (e: any) { alert('Erro ao salvar correção: ' + e.message); }
    finally { setSalvandoCorrecao(false); }
  };

  // Apaga uma tentativa que não é do aluno (ex.: brincadeira de colega). O banco
  // guarda uma cópia em respostas_excluidas e a tentativa deixa de contar no limite.
  const excluirTentativa = async (r: Resposta) => {
    if (!provaResultados) return;
    if (!confirm(`Excluir a tentativa de ${r.aluno_nome} (nº ${r.aluno_numero ?? '-'}, turma ${r.turma_id}) enviada em ${formatarDataAcre(dataDoServidor(r.enviado_em))} às ${formatarHoraAcre(dataDoServidor(r.enviado_em))}?\n\nEla deixa de contar nas tentativas do aluno. Uma cópia fica arquivada no banco.\n\nSe essa tentativa já tinha ido para a tela Notas, confira a nota do aluno lá.`)) return;
    const { data, error } = await supabase.from('respostas').delete().eq('id', r.id).select('id');
    if (error) { alert('Erro ao excluir a tentativa: ' + error.message); return; }
    if (!data?.length) { alert('Não foi possível excluir (sem permissão). Entre como professor e tente de novo.'); return; }
    setResultados(prev => prev.filter(x => x.id !== r.id));
  };

  // Agrupa as respostas de "Ver Resultados" por aluno (até 3 tentativas,
  // ver MAX_TENTATIVAS/lógica de bloqueio em ResponderProva.tsx) — cada
  // grupo vira um card com o histórico de tentativas (data+hora) e destaca
  // a de maior nota, que é a considerada oficial (ver getMelhorTentativa,
  // usada também em AvaliacaoResultados.tsx pra casar com a nota impressa).
  const gruposResultados = React.useMemo(() => {
    const chaveDe = (r: Resposta) => r.aluno_numero != null
      ? `${r.turma_id}|${r.aluno_numero}`
      : `nome|${r.aluno_nome.toLowerCase().trim()}`;
    const mapa = new Map<string, Resposta[]>();
    resultados.forEach(r => {
      const k = chaveDe(r);
      if (!mapa.has(k)) mapa.set(k, []);
      mapa.get(k)!.push(r);
    });
    return Array.from(mapa.values())
      .map(tentativas => {
        const ordenadas = [...tentativas].sort((a, b) => new Date(a.enviado_em).getTime() - new Date(b.enviado_em).getTime());
        const melhor = ordenadas.reduce((m, r) => (notaEfetiva(r) ?? -1) > (notaEfetiva(m) ?? -1) ? r : m, ordenadas[0]);
        return { aluno_nome: ordenadas[0].aluno_nome, aluno_numero: ordenadas[0].aluno_numero, turma_id: ordenadas[0].turma_id, tentativas: ordenadas, melhorId: melhor.id };
      })
      .sort((a, b) => (a.turma_id || '').localeCompare(b.turma_id || '', 'pt-BR')
        || (a.aluno_numero ?? 999) - (b.aluno_numero ?? 999)
        || a.aluno_nome.localeCompare(b.aluno_nome, 'pt-BR'));
  }, [resultados]);

  return (
    <div className="p-4 flex flex-col gap-4 pb-36">
      <div className="bg-primary rounded-[2rem] p-5 text-white shadow-lg shadow-primary/30 relative overflow-hidden">
        <div className="absolute top-0 right-0 w-32 h-32 bg-white/10 rounded-full blur-3xl -mr-10 -mt-10" />
        <h2 className="text-xl font-bold relative z-10">📝 Provas Online</h2>
        <p className="text-sm relative z-10 mt-0.5 text-white/80">Crie e gerencie avaliações para os alunos</p>
      </div>

      <div className="flex gap-2 bg-gray-100 rounded-2xl p-1">
        {[{ key: 'lista', label: 'Minhas Provas' }, { key: 'criar', label: 'Criar Prova' }].map(t => (
          <button key={t.key} onClick={() => setTab(t.key as any)}
            className={`flex-1 py-2 rounded-xl text-sm font-bold transition-all ${tab === t.key ? 'bg-white text-primary shadow-sm' : 'text-gray-500'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'lista' && (
        <div className="flex flex-col gap-3">
          {loading && <p className="text-center text-gray-400 text-sm py-4">Carregando...</p>}
          {!loading && provas.length === 0 && (
            <div className="text-center py-10 text-gray-400">
              <FileText className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p className="font-medium">Nenhuma prova criada ainda.</p>
            </div>
          )}
          {provas.map(prova => (
            <div key={prova.id} className="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm flex flex-col gap-3">
              <div className="flex items-start justify-between">
                <div>
                  <p className="font-bold text-gray-800">{prova.titulo}</p>
                  <p className="text-xs text-gray-400 mt-0.5">{getLabelGrupo(prova.turma_id)} · {new Date(prova.criado_em).toLocaleDateString('pt-BR')}</p>
                </div>
                <button onClick={() => deletarProva(prova.id)} className="text-gray-300 hover:text-red-400 transition-colors">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <div className="bg-primary/5 rounded-xl px-3 py-2 flex items-center justify-between">
                <div>
                  <p className="text-xs text-gray-400">Código de acesso</p>
                  <p className="font-mono font-black text-primary text-lg tracking-widest">{prova.codigo}</p>
                </div>
                <button onClick={() => copiarCodigo(prova.codigo)} className="text-primary hover:text-primary-light transition-colors">
                  {copiado === prova.codigo ? <CheckCircle className="w-5 h-5 text-green-500" /> : <Copy className="w-5 h-5" />}
                </button>
              </div>
              <button onClick={() => compartilharProva(prova)}
                className={`w-full py-2.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all ${compartilhado === prova.id ? 'bg-green-500 text-white' : 'bg-blue-500 hover:bg-blue-600 text-white'}`}>
                {compartilhado === prova.id ? <><CheckCircle className="w-4 h-4" /> Link copiado!</> : <><Share2 className="w-4 h-4" /> Compartilhar link + código</>}
              </button>
              {editandoTextoId === prova.id ? (
                <div className="flex flex-col gap-2 border border-gray-200 rounded-xl p-3">
                  <p className="text-xs font-semibold text-gray-500">Texto de apoio {prova.texto_apoio ? '' : '(esta prova ainda não tem)'}</p>
                  <textarea value={textoEdit} onChange={e => setTextoEdit(e.target.value)} rows={10}
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/20" />
                  <p className="text-xs text-gray-400">{textoEdit.trim().length} caracteres</p>
                  {erroTexto && <p className="text-xs text-red-500">{erroTexto}</p>}
                  <div className="flex gap-2">
                    <button onClick={() => resumirTexto(prova)} disabled={resumindoTexto || salvandoTexto}
                      className="flex-1 py-2 rounded-xl bg-amber-100 text-amber-800 font-bold text-sm disabled:opacity-50">
                      {resumindoTexto ? 'Resumindo...' : 'Resumir com IA'}
                    </button>
                    <button onClick={() => salvarTexto(prova)} disabled={resumindoTexto || salvandoTexto}
                      className="flex-1 py-2 rounded-xl bg-primary text-white font-bold text-sm disabled:opacity-50">
                      {salvandoTexto ? 'Salvando...' : 'Salvar'}
                    </button>
                    <button onClick={() => setEditandoTextoId(null)} disabled={salvandoTexto}
                      className="px-3 py-2 rounded-xl border border-gray-200 text-gray-500 text-sm">Cancelar</button>
                  </div>
                </div>
              ) : (
                <button onClick={() => abrirEditorTexto(prova)}
                  className="w-full py-2 rounded-xl bg-amber-50 text-amber-800 font-bold text-sm flex items-center justify-center gap-2 hover:bg-amber-100 transition-colors">
                  <FileText className="w-4 h-4" /> {prova.texto_apoio ? 'Editar / resumir texto de apoio' : 'Adicionar texto de apoio'}
                </button>
              )}
              {editandoRegraId === prova.id ? (
                <div className="flex flex-col gap-3 border border-gray-200 rounded-xl p-3">
                  <FormularioRegraAtraso prazo={prazoEdit} faixas={faixasEdit} onPrazo={setPrazoEdit} onFaixas={setFaixasEdit} />
                  {prazoEdit && !erroNasFaixas(faixasEdit) && (
                    <TabelaPrazos regra={{ prazo_integral: localAcreParaISO(prazoEdit), faixas_atraso: faixasEdit }} />
                  )}
                  {erroRegra && <p role="alert" className="text-xs text-red-600">{erroRegra}</p>}
                  <div className="flex gap-2">
                    <button onClick={() => salvarRegra(prova)} disabled={salvandoRegra}
                      className="flex-1 py-2 rounded-xl bg-primary text-white font-bold text-sm disabled:opacity-50">
                      {salvandoRegra ? 'Salvando...' : 'Salvar prazo'}
                    </button>
                    <button onClick={() => setEditandoRegraId(null)} disabled={salvandoRegra}
                      className="px-3 py-2 rounded-xl border border-gray-200 text-gray-500 text-sm">Cancelar</button>
                  </div>
                </div>
              ) : (
                <button onClick={() => abrirEditorRegra(prova)}
                  className="w-full py-2 rounded-xl bg-gray-100 text-gray-700 font-bold text-sm flex items-center justify-center gap-2 hover:bg-gray-200 transition-colors">
                  <Clock className="w-4 h-4" /> {prova.prazo_integral
                    ? `Prazo: ${formatarDataAcre(new Date(prova.prazo_integral))} às ${formatarHoraAcre(new Date(prova.prazo_integral))}`
                    : 'Definir prazo e descontos'}
                </button>
              )}
              <button onClick={() => verResultados(prova)}
                className="w-full py-2 rounded-xl bg-primary/10 text-primary font-bold text-sm flex items-center justify-center gap-2 hover:bg-primary/20 transition-colors">
                <Eye className="w-4 h-4" /> Ver Resultados
              </button>
            </div>
          ))}
        </div>
      )}

      {tab === 'criar' && (
        <div className="flex flex-col gap-4">
          {sucesso && (
            <div className="bg-green-50 border border-green-200 rounded-2xl p-4 flex items-center gap-3">
              <CheckCircle className="w-5 h-5 text-green-500 shrink-0" />
              <p className="text-green-700 font-bold text-sm">Prova criada e publicada com sucesso! 🎉</p>
            </div>
          )}
          <div className="bg-white border border-gray-100 rounded-2xl p-4 flex flex-col gap-3 shadow-sm">
            <p className="font-bold text-gray-700 text-sm">Informações da Prova</p>
            <input value={titulo} onChange={e => setTitulo(e.target.value)} placeholder="Título da prova"
              className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-primary/20" />
            <textarea value={descricao} onChange={e => setDescricao(e.target.value)} placeholder="Instruções (opcional)" rows={2}
              className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-primary/20 resize-none" />
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs text-gray-500 font-semibold mb-1 block">Grupo de Turmas</label>
                <select value={grupo} onChange={e => setGrupo(e.target.value)}
                  className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-primary/20">
                  {GRUPOS.map(g => <option key={g.id} value={g.id}>{g.label}</option>)}
                </select>
                <p className="text-xs text-gray-400 mt-1">{getTurmasDoGrupo(grupo).join(', ')}</p>
              </div>
              <div>
                <label className="text-xs text-gray-500 font-semibold mb-1 block">Data Limite</label>
                <input type="datetime-local" value={dataLimite} onChange={e => setDataLimite(e.target.value)}
                  className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-primary/20" />
              </div>
            </div>
          </div>

          <div className="bg-white border border-gray-100 rounded-2xl p-4 flex flex-col gap-3 shadow-sm">
            <p className="font-bold text-gray-700 text-sm">Prazo e desconto por atraso</p>
            <FormularioRegraAtraso prazo={novoPrazo} faixas={novasFaixas} onPrazo={setNovoPrazo} onFaixas={setNovasFaixas} />
          </div>

          <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 flex flex-col gap-2">
            <div className="flex items-center gap-2 mb-1">
              <BookOpen className="w-4 h-4 text-blue-600" />
              <p className="font-bold text-blue-700 text-sm">Importar Prova do Word</p>
            </div>
            <input ref={fileInputRef} type="file" accept=".docx,.doc" onChange={handleImportarWord} className="hidden" id="word-import" />
            <label htmlFor="word-import"
              className={`flex items-center justify-center gap-2 py-3 rounded-xl border-2 border-dashed border-blue-300 bg-white text-blue-600 font-bold text-sm cursor-pointer hover:bg-blue-50 transition-colors ${importando ? 'opacity-50 pointer-events-none' : ''}`}>
              <Upload className="w-4 h-4" />
              {importando ? 'Importando...' : 'Selecionar arquivo .docx'}
            </label>
            {erroImport && (
              <div className="flex items-start gap-2 bg-red-50 border border-red-200 rounded-xl p-2.5">
                <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                <p className="text-xs text-red-600">{erroImport}</p>
              </div>
            )}
          </div>

          {questoes.map((q, idx) => (
            <div key={q.id} className="bg-white border border-gray-100 rounded-2xl p-4 flex flex-col gap-3 shadow-sm">
              <div className="flex items-center justify-between">
                <span className={`text-xs font-bold px-2 py-1 rounded-lg ${
                  q.tipo === 'multipla_escolha' ? 'text-primary bg-primary/10'
                  : q.tipo === 'composta' ? 'text-orange-700 bg-orange-100'
                  : 'text-purple-700 bg-purple-100'
                }`}>
                  {idx + 1}. {q.tipo === 'multipla_escolha' ? 'Múltipla Escolha' : q.tipo === 'composta' ? 'Composta (sub-itens)' : 'Dissertativa'}
                </span>
                <button onClick={() => removerQuestao(q.id)} className="text-gray-300 hover:text-red-400 p-1">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <textarea value={q.enunciado} onChange={e => atualizarQuestao(q.id, 'enunciado', e.target.value)}
                placeholder="Enunciado da questão..." rows={3}
                className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-primary/20 resize-none" />
              {q.imagem ? (
                <div className="relative rounded-xl overflow-hidden border border-gray-200">
                  <img src={q.imagem} alt="" className="w-full max-h-48 object-contain bg-gray-50" />
                  <button onClick={() => atualizarQuestao(q.id, 'imagem', null)}
                    className="absolute top-2 right-2 bg-red-500 text-white rounded-full w-6 h-6 flex items-center justify-center">
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <label className="flex items-center gap-2 text-xs text-gray-400 cursor-pointer hover:text-primary group">
                  <input type="file" accept="image/*" className="hidden"
                    onChange={e => { const file = e.target.files?.[0]; if (file) handleImagemEnunciado(q.id, file); e.target.value = ''; }} />
                  <div className="flex items-center gap-1.5 bg-gray-50 border border-dashed border-gray-300 rounded-xl px-3 py-2">
                    <ImageIcon className="w-3.5 h-3.5" /><span>Adicionar imagem</span>
                  </div>
                </label>
              )}
              {q.tipo === 'multipla_escolha' && (
                <div className="flex flex-col gap-2">
                  <p className="text-xs font-semibold text-gray-500">
                    Alternativas {q.resposta_correta !== ''
                      ? <span className="ml-1.5 text-green-600">✓ Gabarito: {LETRAS[parseInt(q.resposta_correta)]}</span>
                      : <span className="ml-1.5 text-amber-500">⚠ Marque o gabarito</span>}
                  </p>
                  {q.opcoes.map((op, i) => (
                    <div key={i} className={`flex items-center gap-2 rounded-xl border px-2 py-1.5 ${q.resposta_correta === String(i) ? 'border-green-300 bg-green-50' : 'border-gray-200 bg-gray-50'}`}>
                      <button onClick={() => atualizarQuestao(q.id, 'resposta_correta', q.resposta_correta === String(i) ? '' : String(i))}
                        className={`w-7 h-7 rounded-full border-2 flex items-center justify-center shrink-0 font-bold text-xs ${q.resposta_correta === String(i) ? 'border-green-500 bg-green-500 text-white' : 'border-gray-300 text-gray-400'}`}>
                        {q.resposta_correta === String(i) ? '✓' : LETRAS[i]}
                      </button>
                      <input value={op} onChange={e => atualizarOpcao(q.id, i, e.target.value)} placeholder={`Alternativa ${LETRAS[i]}`}
                        className="flex-1 bg-transparent text-sm outline-none placeholder:text-gray-300" />
                      {q.opcoes.length > 2 && <button onClick={() => removerOpcao(q.id, i)} className="text-gray-300 hover:text-red-400"><X className="w-3 h-3" /></button>}
                    </div>
                  ))}
                  {q.opcoes.length < 5 && (
                    <button onClick={() => adicionarOpcao(q.id)} className="text-xs text-primary font-semibold flex items-center gap-1 hover:underline">
                      <Plus className="w-3 h-3" /> Adicionar alternativa {LETRAS[q.opcoes.length]}
                    </button>
                  )}
                </div>
              )}
              {q.tipo === 'composta' && (
                <div className="flex flex-col gap-2">
                  <p className="text-xs font-semibold text-orange-700">Sub-itens (corrigidos por IA)</p>
                  {(q.subitens || []).map((s, i) => (
                    <div key={i} className="flex items-start gap-2 bg-orange-50 border border-orange-200 rounded-xl px-3 py-2">
                      <span className="font-black text-orange-700 text-sm mt-1 shrink-0">{s.letra})</span>
                      <input value={s.enunciado} onChange={e => atualizarSubItem(q.id, i, e.target.value)}
                        placeholder={`Enunciado do sub-item ${s.letra}`}
                        className="flex-1 bg-transparent text-sm outline-none placeholder:text-gray-400" />
                      {(q.subitens || []).length > 1 && (
                        <button onClick={() => removerSubItem(q.id, i)} className="text-gray-300 hover:text-red-400 mt-0.5"><X className="w-3 h-3" /></button>
                      )}
                    </div>
                  ))}
                  {(q.subitens || []).length < 5 && (
                    <button onClick={() => adicionarSubItem(q.id)} className="text-xs text-orange-700 font-semibold flex items-center gap-1 hover:underline">
                      <Plus className="w-3 h-3" /> Adicionar sub-item
                    </button>
                  )}
                </div>
              )}
              <div className="flex items-center gap-2 pt-1 border-t border-gray-100">
                <label className="text-xs text-gray-500 font-semibold">Pontos:</label>
                <input type="number" value={q.pontos} onChange={e => atualizarQuestao(q.id, 'pontos', parseFloat(e.target.value) || 0)}
                  min="0.5" max="10" step="0.5" disabled={q.tipo === 'composta'}
                  className="w-20 bg-gray-50 border border-gray-200 rounded-xl px-3 py-1.5 text-sm outline-none text-center disabled:opacity-50" />
                {q.tipo === 'composta' && <span className="text-xs text-gray-400">(1 pt por sub-item)</span>}
              </div>
            </div>
          ))}

          <div className="grid grid-cols-3 gap-2">
            <button onClick={() => adicionarQuestao('multipla_escolha')}
              className="py-3 rounded-2xl border-2 border-dashed border-primary/30 text-primary font-bold text-xs hover:bg-primary/5 flex items-center justify-center gap-1">
              <Plus className="w-3 h-3" /> Múltipla Escolha
            </button>
            <button onClick={() => adicionarQuestao('dissertativa')}
              className="py-3 rounded-2xl border-2 border-dashed border-gray-300 text-gray-500 font-bold text-xs hover:bg-gray-50 flex items-center justify-center gap-1">
              <Plus className="w-3 h-3" /> Dissertativa
            </button>
            <button onClick={() => adicionarQuestao('composta')}
              className="py-3 rounded-2xl border-2 border-dashed border-orange-300 text-orange-600 font-bold text-xs hover:bg-orange-50 flex items-center justify-center gap-1">
              <Plus className="w-3 h-3" /> Composta a/b
            </button>
          </div>
        </div>
      )}

      {tab === 'resultados' && provaResultados && (
        <div className="flex flex-col gap-3">
          <div className="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm">
            <p className="font-bold text-gray-800">{provaResultados.titulo}</p>
            <p className="text-xs text-gray-400 mt-0.5">
              {getLabelGrupo(provaResultados.turma_id)} · {gruposResultados.length} aluno{gruposResultados.length !== 1 ? 's' : ''} · {resultados.length} tentativa{resultados.length !== 1 ? 's' : ''}
            </p>
          </div>
          {avisoFalta && (
            <p role="status" className="bg-green-50 border border-green-200 rounded-2xl px-4 py-3 text-sm text-green-800 font-medium">{avisoFalta}</p>
          )}
          {resultados.length === 0 && (
            <div className="text-center py-8 text-gray-400">
              <Users className="w-10 h-10 mx-auto mb-2 opacity-30" />
              <p className="text-sm">Nenhuma resposta ainda.</p>
            </div>
          )}
          {gruposResultados.map(g => {
            const temCorrigiveis = questoesProva.some(q => q.tipo === 'dissertativa' || q.tipo === 'composta');
            const justificada = faltas.some(x => x.turma_id === g.turma_id && x.aluno_numero === g.aluno_numero);
            const atrasado = g.tentativas.some(entregueComAtraso);
            return (
              <div key={`${g.turma_id}|${g.aluno_numero ?? g.aluno_nome}`} className="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <p className="font-bold text-gray-800 text-sm min-w-0">{g.aluno_nome}</p>
                  <span className="text-xs text-gray-500 shrink-0 whitespace-nowrap pl-2">
                    {g.aluno_numero ? `Nº ${g.aluno_numero} · ` : ''}{g.turma_id ? `Turma ${g.turma_id}` : ''}
                  </span>
                </div>
                <div className="flex flex-col gap-1.5">
                  {g.tentativas.map((r, i) => {
                    const temErroIA = r.correcoes_dissertativas?.some(c => c.justificativa?.includes('Erro'));
                    const ehMelhor = r.id === g.melhorId;
                    return (
                      <div key={r.id} className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 border ${ehMelhor ? 'bg-green-50 border-green-200' : 'bg-gray-50 border-gray-100'}`}>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-gray-600">
                            Tentativa {i + 1}/{g.tentativas.length}
                            {ehMelhor && g.tentativas.length > 1 && <span className="text-green-600"> · ✓ nota considerada</span>}
                          </p>
                          <p className="text-[11px] text-gray-500">
                            {formatarDataAcre(dataDoServidor(r.enviado_em))} às {formatarHoraAcre(dataDoServidor(r.enviado_em))}
                          </p>
                          {entregueComAtraso(r) && (
                            <p className="text-[11px] font-bold text-amber-700">
                              Entregue com atraso ({r.dias_atraso} {r.dias_atraso === 1 ? 'dia' : 'dias'}){justificada ? ' · falta justificada' : ''}
                            </p>
                          )}
                          {r.percentual_aplicado != null && (
                            <p className="text-[11px] text-gray-500">
                              Corrigida {formatarNota1(r.nota)} · vale {r.percentual_aplicado}% · final {formatarNota1(notaEfetiva(r))}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className={`text-lg font-black ${(notaEfetiva(r) ?? 0) >= 6 ? 'text-green-500' : 'text-red-500'}`}>
                            {notaEfetiva(r)?.toFixed(1) ?? '—'}
                          </span>
                          <button onClick={() => excluirTentativa(r)} title="Excluir esta tentativa (não é do aluno)" aria-label="Excluir tentativa"
                            className="p-1.5 rounded-lg bg-red-50 text-red-600 border border-red-200">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                          {temCorrigiveis && (
                            <button onClick={() => abrirCorrecaoManual(r)}
                              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${temErroIA ? 'bg-amber-100 text-amber-700 border border-amber-300' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
                              <Edit2 className="w-3 h-3" />
                              {temErroIA ? 'Corrigir' : 'Editar'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                {g.aluno_numero != null && (atrasado || justificada) && (
                  <button disabled={salvandoFalta} aria-pressed={justificada}
                    onClick={() => alterarFalta({ turma_id: g.turma_id, aluno_numero: g.aluno_numero!, aluno_nome: g.aluno_nome }, !justificada, true)}
                    className={`w-full py-2 rounded-xl text-xs font-bold border disabled:opacity-50 ${justificada
                      ? 'bg-green-50 border-green-300 text-green-800' : 'bg-amber-100 border-amber-300 text-amber-800'}`}>
                    {justificada ? '✓ Falta justificada (100%) · tocar para desfazer' : 'Marcar falta justificada (vale 100%)'}
                  </button>
                )}
                {g.aluno_numero != null && (
                  <TentativaExtra nome={g.aluno_nome} usadas={g.tentativas.length}
                    limiteBase={limiteBaseTentativas(bimestreDoTitulo(provaResultados.titulo))}
                    extras={extras[`${g.turma_id}|${g.aluno_numero}`] || 0} ocupado={salvandoExtra}
                    onAlterar={q => alterarExtra(g.turma_id, g.aluno_numero!, g.aluno_nome, q)} />
                )}
                {g.tentativas.some(r => r.correcoes_dissertativas?.some(c => c.justificativa?.includes('Erro'))) && (
                  <div className="flex items-center gap-1.5 bg-amber-50 border border-amber-200 rounded-xl px-3 py-1.5">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <p className="text-xs text-amber-700 font-medium">IA não corrigiu — correção manual necessária</p>
                  </div>
                )}
              </div>
            );
          })}
          {provaResultados.prazo_integral && (
            <FaltaSemEnvio
              turmas={getTurmasDoGrupo(provaResultados.turma_id).length ? getTurmasDoGrupo(provaResultados.turma_id) : [provaResultados.turma_id]}
              faltas={faltas}
              comEnvio={new Set(resultados.map(r => `${r.turma_id}|${r.aluno_numero}`))}
              ocupado={salvandoFalta}
              onMarcar={a => alterarFalta(a, true, false)}
              onDesmarcar={x => alterarFalta(x, false, false)}
            />
          )}
          <button onClick={() => { setTab('lista'); setProvaResultados(null); setResultados([]); setQuestoesProva([]); }}
            className="w-full py-3 rounded-2xl bg-gray-100 text-gray-600 font-bold text-sm">
            ← Voltar
          </button>
        </div>
      )}

      {tab === 'criar' && (
        <div className="fixed bottom-20 left-0 right-0 px-4 z-50">
          <button onClick={salvarProva} disabled={salvando || sucesso}
            className="w-full py-4 rounded-2xl font-bold text-white shadow-xl hover:opacity-90 active:scale-95 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
            style={{ background: 'linear-gradient(135deg, #1a3a7c, #3b6fd4)' }}>
            {salvando ? <><span className="animate-spin">⟳</span> Salvando...</>
              : sucesso ? <><CheckCircle className="w-5 h-5" /> Publicada!</>
              : <>✓ Publicar Prova</>}
          </button>
        </div>
      )}

      {respostaCorrigir && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-end md:items-center justify-center p-0 md:p-4">
          <div className="bg-white w-full max-w-lg md:rounded-3xl rounded-t-3xl max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between p-4 border-b border-gray-100 sticky top-0 bg-white rounded-t-3xl">
              <div>
                <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">Correção Manual</p>
                <p className="font-bold text-gray-900">{respostaCorrigir.aluno_nome}</p>
                <p className="text-xs text-gray-400">Turma {respostaCorrigir.turma_id}</p>
              </div>
              <button onClick={() => setRespostaCorrigir(null)} className="w-10 h-10 rounded-full hover:bg-gray-100 flex items-center justify-center">
                <X className="w-5 h-5 text-gray-500" />
              </button>
            </div>
            <div className="overflow-y-auto px-4 py-4 flex flex-col gap-4">
              {questoesProva.filter(q => q.tipo === 'dissertativa' || q.tipo === 'composta').map((q, idx) => {
                const correcaoAtual = respostaCorrigir.correcoes_dissertativas?.find(c => c.questao_id === q.id);
                const temErro = correcaoAtual?.justificativa?.includes('Erro');
                if (q.tipo === 'composta' && q.subitens) {
                  const ptsPorSub = q.pontos / q.subitens.length;
                  return (
                    <div key={q.id} className="bg-orange-50 rounded-2xl p-4 flex flex-col gap-3 border border-orange-200">
                      <p className="text-xs font-bold text-orange-700 uppercase tracking-wide">Questão Composta {idx + 1}</p>
                      <p className="text-sm text-gray-700 leading-relaxed">{q.enunciado}</p>
                      {q.subitens.map(s => {
                        const chave = `${q.id}_${s.letra}`;
                        const respAluno = respostaCorrigir.respostas?.[chave] || '';
                        const corrSub = respostaCorrigir.correcoes_dissertativas?.find(c => c.questao_id === chave);
                        return (
                          <div key={chave} className="bg-white rounded-xl p-3 border border-orange-100 flex flex-col gap-2">
                            <p className="text-sm font-bold text-orange-700">{s.letra}) {s.enunciado}</p>
                            <div className="bg-gray-50 rounded-lg p-2 border border-gray-200">
                              <p className="text-xs text-gray-400 font-bold mb-1">Resposta do aluno</p>
                              <p className="text-sm text-gray-800">{respAluno || <span className="italic text-gray-400">(em branco)</span>}</p>
                            </div>
                            {corrSub && !corrSub.justificativa?.includes('Erro') && (
                              <div className="flex items-center gap-1.5 text-xs text-purple-600">
                                <Brain className="w-3 h-3" />
                                <span>IA: {corrSub.pontos_obtidos}/{corrSub.pontos_total} pts — {corrSub.justificativa}</span>
                              </div>
                            )}
                            <div className="flex items-center gap-2">
                              <label className="text-xs font-bold text-gray-600">Nota:</label>
                              <input type="number" min="0" max={ptsPorSub} step="0.5"
                                value={notasManual[chave] ?? '0'}
                                onChange={e => setNotasManual(prev => ({ ...prev, [chave]: e.target.value }))}
                                className="w-20 bg-white border-2 border-orange-300 rounded-xl px-2 py-1.5 text-center font-bold text-orange-700 outline-none text-sm" />
                              <span className="text-xs text-gray-400">/ {ptsPorSub} pts</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                }
                const respostaAluno = respostaCorrigir.respostas?.[q.id] || '';
                return (
                  <div key={q.id} className="bg-gray-50 rounded-2xl p-4 flex flex-col gap-3">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-bold text-gray-500 uppercase tracking-wide">Dissertativa {idx + 1}</p>
                      <span className="text-xs text-gray-400">{q.pontos} pt{q.pontos !== 1 ? 's' : ''}</span>
                    </div>
                    <p className="text-sm text-gray-700 leading-relaxed">{q.enunciado}</p>
                    <div className="bg-white rounded-xl p-3 border border-gray-200">
                      <p className="text-xs font-bold text-gray-400 uppercase mb-1">Resposta do aluno</p>
                      <p className="text-sm text-gray-800 whitespace-pre-wrap">{respostaAluno || <span className="italic text-gray-400">(em branco)</span>}</p>
                    </div>
                    {correcaoAtual && !temErro && (
                      <div className="bg-purple-50 rounded-xl p-3 border border-purple-100">
                        <div className="flex items-center gap-1.5 mb-1">
                          <Brain className="w-3.5 h-3.5 text-purple-600" />
                          <p className="text-xs font-bold text-purple-600">Correção da IA: {correcaoAtual.pontos_obtidos}/{correcaoAtual.pontos_total} pts</p>
                        </div>
                        <p className="text-xs text-gray-600 italic">{correcaoAtual.justificativa}</p>
                      </div>
                    )}
                    <div className="flex items-center gap-3">
                      <label className="text-sm font-bold text-gray-700">Nota manual:</label>
                      <input type="number" min="0" max={q.pontos} step="0.5"
                        value={notasManual[q.id] ?? '0'}
                        onChange={e => setNotasManual(prev => ({ ...prev, [q.id]: e.target.value }))}
                        className="w-24 bg-white border-2 border-primary/30 rounded-xl px-3 py-2 text-center font-bold text-primary outline-none focus:border-primary" />
                      <span className="text-sm text-gray-400">/ {q.pontos} pts</span>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="p-4 border-t border-gray-100 sticky bottom-0 bg-white rounded-b-3xl">
              <button onClick={salvarCorrecaoManual} disabled={salvandoCorrecao}
                className="w-full py-3.5 rounded-2xl font-bold text-white flex items-center justify-center gap-2 disabled:opacity-50 transition-all"
                style={{ background: 'linear-gradient(135deg, #1a3a7c, #3b6fd4)' }}>
                {salvandoCorrecao ? <><span className="animate-spin">⟳</span> Salvando...</> : <><Save className="w-5 h-5" /> Salvar Correção</>}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
