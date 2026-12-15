import { fetchAutenticado } from '../../utils/fetchAutenticado';
import React, { useState, useEffect } from "react";
import { cn } from "../AppLayout";
import { X, FileDown, Save, Upload, Loader2, Check, RefreshCw } from "lucide-react";
import { PainelProvasTurma } from "./PainelProvasTurma";
import { BaixarListasImpressa } from "./BaixarListasImpressa";
import { ImagensTodasTurmas } from "./ImagensTodasTurmas";
import { salvarNotas, buscarNotas, editarNota, sincronizarNomesAlunos, planejarSincroniaNomesNotas, aplicarSincroniaNomesNotas, buscarAlunosEspeciais, supabase } from "../../data/supabase";
import { EditorNota } from "./EditorNota";
import { criarVerificadorAee } from "../../domain/alunosAee";
import { buscarRemanejados, ehTransferenciaErroneaDeImportacao, saidaAnterior, chaveNomeSituacao, chavesCanonicasDeNomesCompativeis } from "../../domain/situacaoAluno";
import { bimestreAtual } from "../../domain/useRelatorioFrequencia";
import { formatarNome } from "../../utils/formatarNome";
import { lerArquivoNotas, escolherMaisRecentes, salvarNotasImportadas, exportarNotasTurma, exportarNotasTodas, type NotasTurmaImportada, type AlunoExportado } from "../../domain/importarNotasExcel";
import { TURMAS_EF } from '../../domain/turmasEf';


const TURMAS = TURMAS_EF;

// Mapeamento bimestre -> meses (para calcular faltas)
const MESES_BIMESTRE: Record<number, number[]> = {
  1: [2, 3, 4],    // fev, mar, abr
  2: [5, 6, 7],    // mai, jun, jul
  3: [8, 9, 10],   // ago, set, out
  4: [10, 11, 12], // out, nov, dez
};

function situacaoAbrev(situacao?: string | null): string {
  const s = (situacao ?? '').toLowerCase();
  if (s.includes('transferi')) return 'Transf.';
  if (s.includes('remanej')) return 'Remanej.';
  return 'Fora';
}

interface AlunoNota {
  num: number;
  nome: string;
  nota: number | null;
  /** Nota calculada pela frequência, mostrada quando não há nota lançada. */
  notaFrequencia?: number | null;
  situacao: string;
  data_situacao: string;
  faltas?: number;
}

async function buscarFaltasBimestre(turma: string, bimestre: number): Promise<Record<string, number>> {
  try {
    const meses = MESES_BIMESTRE[bimestre] || [];
    const ano = new Date().getFullYear();

    // Busca alunos da turma
    const { data: alunosData } = await supabase
      .from('alunos')
      .select('id, nome')
      .eq('turma_id', turma);
    if (!alunosData || alunosData.length === 0) return {};

    const ids = alunosData.map((a: any) => a.id);

    // Busca registros de frequencia no periodo do bimestre
    const datas = meses.flatMap(m => {
      const inicio = `${ano}-${String(m).padStart(2, '0')}-01`;
      const fim = `${ano}-${String(m).padStart(2, '0')}-31`;
      return [inicio, fim];
    });
    const dataInicio = datas[0];
    const dataFim = datas[datas.length - 1];

    const { data: freqData } = await supabase
      .from('frequencia')
      .select('aluno_id, presente')
      .in('aluno_id', ids)
      .gte('data', dataInicio)
      .lte('data', dataFim);

    if (!freqData) return {};

    // Conta faltas por aluno. Cada registro = 2 aulas de 2h no mesmo dia
    // (turma dividida em dois horários) — mesma regra de
    // useRelatorioFrequencia.ts, pra bater com Relatório de Frequência/
    // Alunos para a Prova/Portal do Aluno.
    const faltasPorId: Record<string, number> = {};
    freqData.forEach((r: any) => {
      if (!r.presente) {
        faltasPorId[r.aluno_id] = (faltasPorId[r.aluno_id] || 0) + 2;
      }
    });

    // Mapeia id -> nome -> faltas
    const faltasPorNome: Record<string, number> = {};
    alunosData.forEach((a: any) => {
      faltasPorNome[a.nome.toUpperCase()] = faltasPorId[a.id] || 0;
    });

    return faltasPorNome;
  } catch (err) {
    console.error('Erro ao buscar faltas:', err);
    return {};
  }
}

// Lista de uma turma como aparece na tela Notas.
async function montarListaNotas(turma: string, bimestre: number): Promise<AlunoNota[]> {
  const data = await buscarNotas(turma, bimestre);
  if (data.length === 0) return [];

  // Busca faltas do app para o bimestre
  const faltasPorNome = await buscarFaltasBimestre(turma, bimestre);

  // "Foi Transferido" sem data em aluno remanejado de outra turma é erro de
  // importação do Simaed (ver situacaoAluno.ts) — mostra como Em Curso.
  const remanejados = await buscarRemanejados();
  const situacaoReal = (d: any) =>
    ehTransferenciaErroneaDeImportacao({ nome: d.nome, turma, situacao: d.situacao, data_situacao: d.data_situacao }, remanejados)
      ? 'Em Curso' : (d.situacao || 'Em Curso');

  // Linhas dos bimestres anteriores, para quem saiu antes e veio sem situação
  const { data: anteriores, error: erroAnteriores } = await supabase
    .from('notas').select('turma, bimestre, nome, nota, situacao, data_situacao')
    .eq('turma', turma).lt('bimestre', bimestre);
  if (erroAnteriores) throw erroAnteriores;

  const linhas = data.map((d: any) => {
    const situacao = situacaoReal(d);
    if (d.nota != null || d.nota_ef != null || situacao !== 'Em Curso') return { ...d, situacao };
    const saida = saidaAnterior<any>(d.nome, anteriores || [], remanejados);
    return saida
      ? { ...d, situacao: saida.situacao, data_situacao: saida.data_situacao }
      : { ...d, situacao };
  });

  return linhas.map((d: any) => ({
    num: d.numero,
    nome: d.nome,
    // Sem nota do Simaed, mostra a nota_ef calculada na tela de Relatórios.
    nota: d.nota ?? d.nota_ef ?? null,
    notaFrequencia: d.nota_ef ?? null,
    situacao: d.situacao,
    data_situacao: d.data_situacao || '',
    faltas: faltasPorNome[d.nome?.toUpperCase()] ?? (d.faltas ?? 0),
  }));
}

const paraExcel = (lista: AlunoNota[]): AlunoExportado[] => lista.map(a => ({
  numero: a.num, nome: a.nome, nota: a.nota, faltas: a.faltas ?? 0, situacao: a.situacao,
}));

// Nota mínima para aprovação (a mesma da prova online).
const NOTA_APROVACAO = 7;

export function GradeReport() {
  const [view, setView] = useState<"notas" | "desempenho" | "grafico">("notas");
  const [bimestre, setBimestre] = useState<1 | 2 | 3 | 4>(() => bimestreAtual());
  const [turma, setTurma] = useState("7B");
  const [alunos, setAlunos] = useState<AlunoNota[]>([]);
  const [desempenho, setDesempenho] = useState<any[]>([]);
  const [grafico, setGrafico] = useState<any[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [saved, setSaved] = useState(false);
  const [gerandoPdf, setGerandoPdf] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [showExcel, setShowExcel] = useState(false);
  const [excelTurmas, setExcelTurmas] = useState<NotasTurmaImportada[]>([]);
  const [excelMsg, setExcelMsg] = useState<string | null>(null);
  const [excelBusy, setExcelBusy] = useState(false);
  // Painel "quem já fez a avaliação": vale só pra turma/bimestre consultados;
  // `vez` muda a cada toque no botão pra buscar tudo de novo.
  const [consultaProvas, setConsultaProvas] = useState<{ turma: string; bimestre: number; vez: number } | null>(null);

  const handleExcelFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files: File[] = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setExcelBusy(true); setExcelMsg(null);
    const lidos: NotasTurmaImportada[] = [];
    const erros: string[] = [];
    for (const f of files) {
      try { lidos.push(...await lerArquivoNotas(f)); } catch (err: any) { erros.push(err.message); }
    }
    setExcelTurmas(escolherMaisRecentes(lidos));
    setExcelMsg(erros.length ? erros.join("\n") : null);
    setExcelBusy(false);
    e.target.value = "";
  };

  const [baixandoTodas, setBaixandoTodas] = useState(false);
  const [avisoTodas, setAvisoTodas] = useState<string | null>(null);
  const [sincNomes, setSincNomes] = useState<{ busy: boolean; msg: string | null }>({ busy: false, msg: null });

  // Alinha o nome nas Notas (todos os bimestres) com o do cadastro dos alunos. Mostra a lista e só grava com OK.
  const sincronizarNomesDasNotas = async () => {
    setSincNomes({ busy: true, msg: null });
    try {
      const mudancas = await planejarSincroniaNomesNotas(TURMAS);
      if (mudancas.length === 0) { setSincNomes({ busy: false, msg: "Os nomes nas Notas já estão iguais ao cadastro." }); return; }
      const lista = mudancas.map(m => `${m.turma} · ${m.bimestre}º bim: ${m.de}  →  ${m.para}`).join("\n");
      if (!window.confirm(`${mudancas.length} nome(s) nas Notas serão corrigidos:\n\n${lista}\n\nAplicar?`)) { setSincNomes({ busy: false, msg: "Nada foi alterado." }); return; }
      const { ok, falhas } = await aplicarSincroniaNomesNotas(mudancas);
      setSincNomes({ busy: false, msg: `${ok} nome(s) corrigido(s) nas Notas.` + (falhas ? ` ${falhas} falharam: faça login novamente e tente de novo.` : "") });
      carregarNotas();
    } catch (e: any) {
      setSincNomes({ busy: false, msg: "Erro: " + e.message });
    }
  };
  const baixarExcelTodas = async () => {
    setBaixandoTodas(true); setAvisoTodas(null);
    try {
      const turmas: { turma: string; alunos: AlunoExportado[] }[] = [];
      const semNotas: string[] = [];
      for (const t of TURMAS) {
        const lista = await montarListaNotas(t, bimestre);
        if (lista.length === 0) semNotas.push(t);
        else turmas.push({ turma: t, alunos: paraExcel(lista) });
      }
      if (turmas.length > 0) exportarNotasTodas(bimestre, turmas);
      if (semNotas.length > 0) setAvisoTodas(`Sem notas no ${bimestre}º bimestre (fora do arquivo): ${semNotas.join(", ")}.`);
    } catch (e: any) {
      setAvisoTodas("Excel não gerado: " + e.message);
    } finally {
      setBaixandoTodas(false);
    }
  };

  const salvarExcel = async () => {
    setExcelBusy(true);
    const ok: string[] = [];
    const falhas: string[] = [];
    for (const t of excelTurmas) {
      try { await salvarNotasImportadas(t); ok.push(t.turma); } catch (err: any) { falhas.push(t.turma + ": " + err.message); }
    }
    setExcelBusy(false);
    setExcelMsg("Salvas: " + (ok.join(", ") || "nenhuma") + "." + (falhas.length ? "\nFalharam: " + falhas.join(" | ") : ""));
    if (!falhas.length) setExcelTurmas([]);
    carregarNotas();
  };

  useEffect(() => {
    if (view === "notas") carregarNotas();
    else if (view === "desempenho") carregarDesempenho();
    else carregarGrafico();
  }, [turma, bimestre, view]);

  // Alunos AEE ganham destaque na lista. `undefined` = a consulta falhou.
  const [cadastroAee, setCadastroAee] = useState<{ nome: string; turma_id: string }[] | null | undefined>(null);
  useEffect(() => {
    buscarAlunosEspeciais().then(setCadastroAee).catch(() => setCadastroAee(undefined));
  }, []);

  // Edição manual: guarda turma/bimestre/nome pra fechar ao trocar de lista.
  const [editando, setEditando] = useState<string | null>(null);
  const chaveEdicao = (nome: string) => `${turma}|${bimestre}|${nome}`;
  const fecharEdicao = (chave: string) => {
    setEditando(null);
    // Devolve o foco ao selo que abriu a edição.
    setTimeout(() => document.querySelector<HTMLButtonElement>(`[data-nota="${CSS.escape(chave)}"]`)?.focus(), 0);
  };
  const salvarEdicao = async (nome: string, nota: number | null) => {
    const chave = chaveEdicao(nome);
    await editarNota(turma, bimestre, nome, nota);
    setAlunos(lista => lista.map(a => a.nome === nome ? { ...a, nota: nota ?? a.notaFrequencia ?? null } : a));
    setConsultaProvas(null);
    fecharEdicao(chave);
  };

  const painelProvas = consultaProvas?.turma === turma && consultaProvas.bimestre === bimestre ? consultaProvas : null;
  const atualizarProvas = () => {
    setConsultaProvas(c => ({ turma, bimestre, vez: (c?.vez ?? 0) + 1 }));
    // Recarrega a lista também, sem descartar um PDF carregado e não salvo.
    if (saved || alunos.length === 0) carregarNotas();
  };

  const carregarNotas = async () => {
    setIsLoading(true);
    try {
      const lista = await montarListaNotas(turma, bimestre);
      if (lista.length === 0) { setAlunos([]); return; }
      setAlunos(lista);
      setSaved(true);
    } catch (e) {
      setAlunos([]);
    } finally {
      setIsLoading(false);
    }
  };

  const carregarDesempenho = async () => {
    setIsLoading(true);
    try {
      const [b1, b2, b3, b4, { data: cadastro }] = await Promise.all([
        buscarNotas(turma, 1),
        buscarNotas(turma, 2),
        buscarNotas(turma, 3),
        buscarNotas(turma, 4),
        supabase.from("alunos").select("nome, turma_id"),
      ]);
      // O nome muda entre bimestres (MAIÚSCULAS x Normal, acentos), então junta pela
      // chave sem acento/caixa — antes juntava pelo nome exato e o aluno saía em
      // duas linhas. Ignora quem só consta no cadastro de OUTRA turma (lista de
      // outra sala gravada por engano) e, havendo mais de uma linha do aluno no
      // mesmo bimestre (nota e nota_ef separadas), fica com a que tem nota.
      const chavesProprias = new Set((cadastro || []).filter((a: any) => a.turma_id === turma).map((a: any) => chaveNomeSituacao(a.nome)));
      const chavesOutras = new Set((cadastro || []).filter((a: any) => a.turma_id !== turma).map((a: any) => chaveNomeSituacao(a.nome)));
      // Nome completo/abreviado ou com erro de digitação em outro bimestre (mesmo nº de chamada).
      const canonicas = chavesCanonicasDeNomesCompativeis(
        [b1, b2, b3, b4].flat().map((a: any) => ({ chave: chaveNomeSituacao(a.nome), numero: a.numero })),
        chavesProprias,
      );
      const porBim = [b1, b2, b3, b4].map((lista: any[]) => {
        const m = new Map<string, any>();
        lista.forEach(a => {
          const chaveOriginal = chaveNomeSituacao(a.nome);
          const k = canonicas.get(chaveOriginal) ?? chaveOriginal;
          if (!chavesProprias.has(k) && !chavesProprias.has(chaveOriginal) && (chavesOutras.has(k) || chavesOutras.has(chaveOriginal))) return;
          const atual = m.get(k);
          if (!atual || (atual.nota == null && a.nota != null)) m.set(k, a);
        });
        return m;
      });
      const chaves = new Set(porBim.flatMap(m => Array.from(m.keys())));
      const resultado = Array.from(chaves).map(chave => {
        const a1 = porBim[0].get(chave);
        const a2 = porBim[1].get(chave);
        const a3 = porBim[2].get(chave);
        const a4 = porBim[3].get(chave);
        const nome = (a1 ?? a2 ?? a3 ?? a4).nome;
        const notas = [a1?.nota, a2?.nota, a3?.nota, a4?.nota];
        const validas = notas.filter(n => n !== null && n !== undefined) as number[];
        const total = validas.reduce((s, n) => s + n, 0);
        const media = validas.length > 0 ? total / validas.length : null;
        const num = a1?.numero || a2?.numero || a3?.numero || a4?.numero;
        return { num, nome, b1: a1?.nota, b2: a2?.nota, b3: a3?.nota, b4: a4?.nota, total, media };
      });
      resultado.sort((a, b) => (a.num || 999) - (b.num || 999));
      setDesempenho(resultado);
    } catch (e) {
      setDesempenho([]);
    } finally {
      setIsLoading(false);
    }
  };

  const carregarGrafico = async () => {
    setIsLoading(true);
    try {
      const resultados = await Promise.all(
        TURMAS.map(async t => {
          const data = await buscarNotas(t, bimestre);
          if (data.length === 0) return null;
          const media = data.reduce((s: number, a: any) => s + Number(a.nota || 0), 0) / data.length;
          return { turma: t, media: parseFloat(media.toFixed(1)) };
        })
      );
      setGrafico(resultados.filter(Boolean));
    } catch (e) {
      setGrafico([]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setIsProcessing(true);
    try {
      const toBase64 = (file: File): Promise<string> =>
        new Promise((res, rej) => {
          const r = new FileReader();
          r.onload = () => res((r.result as string).split(",")[1]);
          r.onerror = rej;
          r.readAsDataURL(file);
        });
      const base64 = await toBase64(file);
      const resp = await fetchAutenticado("/api/claude", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "claude-sonnet-4-5",
          max_tokens: 8000,
          messages: [{
            role: "user",
            content: [
              { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } },
              { type: "text", text: "Extraia os dados dos alunos deste PDF da RELACAO DE NOTAS E CONCEITOS. Retorne SOMENTE um array JSON valido, sem markdown, sem explicacoes, sem texto extra. Formato exato: [{\"num\":1,\"nome\":\"NOME COMPLETO\",\"nota\":7.0,\"situacao\":\"Em Curso\",\"data_situacao\":\"\"}]. Para alunos transferidos use: {\"situacao\":\"Foi Transferido\",\"data_situacao\":\"28/05/2026\"}. Use aspas duplas. Numeros decimais com ponto. Se nao houver data da situacao deixe string vazia." }
            ]
          }]
        })
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error("API erro " + resp.status);
      let text = json.content[0].text;
      let clean = text.replace(/```json|```/g, "").trim();
      const lastBracket = clean.lastIndexOf("}");
      if (lastBracket !== -1 && !clean.endsWith("]")) {
        clean = clean.substring(0, lastBracket + 1) + "]";
      }
      const notas = JSON.parse(clean);

      // Busca faltas do app para cruzar
      const faltasPorNome = await buscarFaltasBimestre(turma, bimestre);
      const alunosComFaltas = notas.map((a: any) => ({
        ...a,
        situacao: a.situacao || 'Em Curso',
        data_situacao: a.data_situacao || '',
        faltas: faltasPorNome[a.nome?.toUpperCase()] ?? 0,
      }));

      setAlunos(alunosComFaltas);
      setSaved(false);
      setShowImport(false);
    } catch (e: any) {
      alert("Erro: " + (e?.message || JSON.stringify(e)));
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSalvar = async () => {
    setIsSaving(true);
    setSyncMsg(null);
    try {
      await salvarNotas(
        turma,
        bimestre,
        alunos.map(a => ({
          numero: a.num,
          nome: a.nome,
          nota: a.nota,
          situacao: a.situacao,
          data_situacao: a.data_situacao,
          faltas: a.faltas ?? 0,
        }))
      );

      // Corrige nomes/sobrenomes dos alunos da turma com base no PDF carregado
      try {
        const { changed, failed } = await sincronizarNomesAlunos(
          turma,
          alunos.map(a => ({ numero: a.num, nome: a.nome }))
        );
        if (changed > 0 || failed > 0) {
          setSyncMsg(
            failed > 0
              ? `${changed} nome(s) corrigido(s) na turma, ${failed} falharam`
              : `${changed} nome(s) corrigido(s) na turma`
          );
        }
      } catch (syncErr: any) {
        setSyncMsg('Notas salvas, mas erro ao corrigir nomes: ' + syncErr.message);
      }

      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (e: any) {
      alert("Erro ao salvar: " + e.message);
    } finally {
      setIsSaving(false);
    }
  };

  const fmtNota = (n: any) => {
    if (n === null || n === undefined) return "-";
    return Number(n).toFixed(1).replace(".", ",");
  };

  const getBarColor = (media: number) => {
    if (media >= NOTA_APROVACAO) return "#10289E";
    if (media >= 3) return "#E07B1A";
    return "#C2352B";
  };

  // Gera PDF no layout do Simaed
  // Uma turma por página; serve tanto para a turma da tela quanto para as 18 de uma vez.
  const gerarPdfNotas = async (turmasPdf: { turma: string; alunos: AlunoNota[] }[], arquivo: string) => {
      const { jsPDF } = await import('jspdf');
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      let brasaoImg: string | null | undefined;

      const desenharTurma = async (turma: string, alunos: AlunoNota[]) => {
      const pW = 210;
      const mL = 10;
      const mR = 10;
      const mT = 10;
      const usableW = pW - mL - mR;

      const cinza = '#F5F5F5';
      const azulEscuro = '#1F2937';
      const borda = '#CCCCCC';
      const azulHeader = '#E8F0FE';
      // Fonte 12 (Helvetica do PDF, com as mesmas medidas da Arial)
      const fonte = 12;

      let y = mT;

      // Tenta carregar brasao
      let brasaoLoaded = false;
      try {
        if (brasaoImg === undefined) {
          brasaoImg = null;
          const res = await fetch('/brasao-acre.png');
          if (res.ok) {
            const buf = await res.arrayBuffer();
            const bytes = new Uint8Array(buf);
            let b64 = '';
            const chunk = 8192;
            for (let i = 0; i < bytes.length; i += chunk) {
              b64 += String.fromCharCode(...bytes.subarray(i, i + chunk));
            }
            brasaoImg = 'data:image/png;base64,' + btoa(b64);
          }
        }
        if (brasaoImg) {
          doc.addImage(brasaoImg, 'PNG', mL + 2, y, 15, 15);
          brasaoLoaded = true;
        }
      } catch (_) {}

      // Cabecalho institucional
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(fonte);
      doc.setTextColor(azulEscuro);
      doc.text('ESTADO DO ACRE', pW / 2, y + 3.5, { align: 'center' });
      doc.text('SECRETARIA DE ESTADO DE EDUCAÇÃO E CULTURA', pW / 2, y + 8.5, { align: 'center' });
      doc.text('ESC INSTITUTO ODILON PRATAGI', pW / 2, y + 13.5, { align: 'center' });
      doc.setFont('helvetica', 'normal');
      doc.text('RUA 12 DE OUTUBRO, 205, PRÉDIO, RAIMUNDO CHAAR, 69932-970, Brasileia/AC', pW / 2, y + 19.5, { align: 'center' });
      doc.text('iop.escola@yahoo.com.br', pW / 2, y + 24.5, { align: 'center' });
      doc.setFont('helvetica', 'bold');
      doc.text('RELAÇÃO DE NOTAS E CONCEITOS', pW / 2, y + 30.5, { align: 'center' });
      y += 32;

      // Borda ao redor do cabecalho institucional
      doc.setDrawColor(borda);
      doc.rect(mL, mT - 2, usableW, y - mT + 2, 'S');

      y += 2;

      // Info turma
      doc.setFillColor(cinza);
      doc.rect(mL, y, usableW, 19, 'F');
      doc.setDrawColor(borda);
      doc.rect(mL, y, usableW, 19, 'S');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(fonte);
      doc.setTextColor(azulEscuro);
      doc.text('Tipo de ensino:  ENSINO REGULAR', mL + 4, y + 5.5);
      doc.text(`Série/etapa:  ${turma.replace(/(\d+)([A-Z])/, '$1º Ano')}`, mL + usableW * 0.55, y + 5.5);
      doc.text(`Turno:  ${/\d+\D*[ABC]/i.test(turma) ? 'Manhã' : 'Tarde'}`, mL + 4, y + 11);
      doc.text(`Turma:  ${turma.replace(/(\d+)([A-Z])/, '$1º $2')}`, mL + usableW * 0.55, y + 11);
      doc.text('Disciplina:  EDUCAÇÃO FÍSICA', mL + 4, y + 16.5);
      y += 19;

      // Header bimestre
      doc.setFillColor(azulHeader);
      doc.rect(mL, y, usableW, 7, 'F');
      doc.setDrawColor(borda);
      doc.rect(mL, y, usableW, 7, 'S');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(fonte);
      doc.setTextColor(azulEscuro);
      doc.text(`Divisão do período letivo:  ${bimestre}º BIMESTRE`, pW / 2, y + 5, { align: 'center' });
      y += 7;

      // Colunas da tabela
      const colNum = 13;
      const colSituacao = 33;
      const colData = 23;
      const colFaltas = 16;
      const colNota = 13;
      const colNome = usableW - colNum - colNota - colFaltas - colSituacao - colData;
      const pos = { y };
      // Altura da linha calculada para a turma inteira caber em uma pagina
      const altRow = Math.min(7, (297 - 7 - y) / (alunos.length + 1));
      const fonteTabela = Math.min(fonte, altRow * 2.6);
      const base = () => pos.y + altRow / 2 + fonteTabela * 0.125;
      // Nomes com so as iniciais maiusculas; "da", "de", "dos" ficam minusculos
      const iniciaisMaiusculas = (nome: string) =>
        nome.trim().toLocaleLowerCase('pt-BR').split(/\s+/)
          .map((p, i) => i > 0 && /^(da|das|de|do|dos|e)$/.test(p)
            ? p
            : p.replace(/(^|[-'’])(\p{L})/gu, (_, sep, letra) => sep + letra.toLocaleUpperCase('pt-BR')))
          .join(' ');
      // Reduz o texto ate caber na coluna
      const caber = (texto: string, largura: number) => {
        let t = texto;
        if (doc.getTextWidth(t) <= largura) return t;
        while (t && doc.getTextWidth(t + '.') > largura) t = t.slice(0, -1);
        return t.trimEnd() + '.';
      };

      const desenharHeader = () => {
        doc.setFillColor('#D1D5DB');
        doc.rect(mL, pos.y, usableW, altRow, 'F');
        doc.setDrawColor(borda);
        let xh = mL;
        [colNum, colNome, colNota, colFaltas, colSituacao, colData].forEach(w => {
          doc.rect(xh, pos.y, w, altRow, 'S');
          xh += w;
        });
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(fonteTabela);
        doc.setTextColor(azulEscuro);
        xh = mL;
        doc.text('Núm.', xh + colNum / 2, base(), { align: 'center' }); xh += colNum;
        doc.text('Nome do aluno', xh + 2, base()); xh += colNome;
        doc.text('Nota', xh + colNota / 2, base(), { align: 'center' }); xh += colNota;
        doc.text('Faltas', xh + colFaltas / 2, base(), { align: 'center' }); xh += colFaltas;
        doc.text('Situação', xh + 2, base()); xh += colSituacao;
        doc.text('Data Sit.', xh + 2, base());
        pos.y += altRow;
      };

      desenharHeader();

      // Linhas dos alunos
      alunos.forEach((aluno, idx) => {
        const bg = idx % 2 === 0 ? '#FFFFFF' : '#F9FAFB';
        doc.setFillColor(bg);
        doc.rect(mL, pos.y, usableW, altRow, 'F');
        doc.setDrawColor(borda);

        let xc = mL;
        [colNum, colNome, colNota, colFaltas, colSituacao, colData].forEach(w => {
          doc.rect(xc, pos.y, w, altRow, 'S');
          xc += w;
        });

        const transferido = /transferi|remanej/.test(aluno.situacao?.toLowerCase() ?? '');
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(fonteTabela);
        doc.setTextColor(azulEscuro);

        xc = mL;
        doc.text(String(aluno.num || ''), xc + colNum / 2, base(), { align: 'center' });
        xc += colNum;

        // Nome longo sai inteiro, com a letra um pouco menor (minimo 9)
        const nome = iniciaisMaiusculas(aluno.nome || '');
        const larguraNome = colNome - 3;
        const fonteNome = Math.min(fonteTabela, fonteTabela * larguraNome / doc.getTextWidth(nome));
        doc.setFontSize(Math.max(fonteNome, Math.min(9, fonteTabela)));
        doc.text(caber(nome, larguraNome + 0.01), xc + 1.5, base());
        doc.setFontSize(fonteTabela);
        xc += colNome;

        if (transferido) {
          doc.setTextColor('#DC2626');
          doc.setFont('helvetica', 'bold');
          doc.text(situacaoAbrev(aluno.situacao), xc + colNota / 2, base(), { align: 'center' });
          doc.setTextColor(azulEscuro);
          doc.setFont('helvetica', 'normal');
        } else {
          doc.text(fmtNota(aluno.nota), xc + colNota / 2, base(), { align: 'center' });
        }
        xc += colNota;

        doc.text(transferido ? '-' : String(aluno.faltas ?? 0), xc + colFaltas / 2, base(), { align: 'center' });
        xc += colFaltas;

        if (transferido) {
          doc.setTextColor('#DC2626');
          doc.setFont('helvetica', 'bold');
        }
        doc.text(caber(aluno.situacao || 'Em Curso', colSituacao - 3), xc + 2, base());
        doc.setTextColor(azulEscuro);
        doc.setFont('helvetica', 'normal');
        xc += colSituacao;

        if (transferido && aluno.data_situacao) {
          doc.setTextColor('#DC2626');
        }
        doc.text(aluno.data_situacao || '', xc + colData / 2, base(), { align: 'center', maxWidth: colData - 1 });
        doc.setTextColor(azulEscuro);

        pos.y += altRow;
      });

      };

      for (let i = 0; i < turmasPdf.length; i++) {
        if (i > 0) doc.addPage();
        await desenharTurma(turmasPdf[i].turma, turmasPdf[i].alunos);
      }
      doc.save(arquivo);
  };

  const avisarErroPdf = (err: unknown) => {
    console.error(err);
    const msg = (err as Error)?.message || String(err);
    alert(/dynamically imported module|Failed to fetch|Importing a module script/i.test(msg)
      ? 'O app foi atualizado. Recarregue a página (F5) e gere o PDF de novo.'
      : 'Erro ao gerar PDF: ' + msg);
  };

  const gerarPdfSimaed = async () => {
    if (alunos.length === 0) return;
    setGerandoPdf(true);
    try {
      const nomeTurma = turma.replace(/([0-9]+)([A-Z])/, '$1o-$2'); // eslint-disable-line
      await gerarPdfNotas([{ turma, alunos }], 'Notas-' + bimestre + 'oBimestre-' + nomeTurma + '.pdf');
    } catch (err) {
      avisarErroPdf(err);
    } finally {
      setGerandoPdf(false);
    }
  };

  const [gerandoPdfTodas, setGerandoPdfTodas] = useState(false);
  const gerarPdfTodas = async () => {
    setGerandoPdfTodas(true); setAvisoTodas(null);
    try {
      const turmasPdf: { turma: string; alunos: AlunoNota[] }[] = [];
      const semNotas: string[] = [];
      for (const t of TURMAS) {
        const lista = await montarListaNotas(t, bimestre);
        if (lista.length === 0) semNotas.push(t); else turmasPdf.push({ turma: t, alunos: lista });
      }
      if (turmasPdf.length > 0) await gerarPdfNotas(turmasPdf, 'Notas-' + bimestre + 'oBimestre-' + TURMAS.length + '-turmas.pdf');
      if (semNotas.length > 0) setAvisoTodas(`Sem notas no ${bimestre}º bimestre (fora do PDF): ${semNotas.join(", ")}.`);
    } catch (err) {
      avisarErroPdf(err);
    } finally {
      setGerandoPdfTodas(false);
    }
  };

  const getStatus = (nota: number) => {
    if (nota >= NOTA_APROVACAO) return { text: "Aprovado", color: "text-green-600" };
    if (nota >= 3) return { text: "Rec.", color: "text-yellow-600" };
    return { text: "Reprov.", color: "text-red-600" };
  };

  const BAR_H = 220;
  const BAR_W = 30;
  const GAP = 10;

  // Resumo da turma (só alunos ativos com nota)
  const ativosNotas = alunos.filter(a => !/transferi|remanej/.test(a.situacao?.toLowerCase() ?? ''));
  const comNota = ativosNotas.filter(a => a.nota !== null);
  const mediaTurma = comNota.length ? comNota.reduce((s, a) => s + (a.nota as number), 0) / comNota.length : null;
  const aprovados = comNota.filter(a => (a.nota as number) >= NOTA_APROVACAO).length;
  const transferidosTotal = alunos.length - ativosNotas.length;
  const serieAtual = turma.charAt(0);
  const series = Array.from(new Set(TURMAS.map(t => t.charAt(0))));

  // Um só formato de selo para qualquer nota; a cor segue o status de getStatus
  // (verde = aprovado, laranja = rec., vermelho = reprovado).
  const notaChip = (nota: number | null) => {
    if (nota === null) return "text-on-surface-variant bg-[#F1F5F9]";
    if (nota >= NOTA_APROVACAO) return "text-[#10289E] bg-[#EFF6FF]";
    if (nota >= 3) return "text-[#9A4708] bg-[#FFEDD5]";
    return "text-[#B42318] bg-[#FDECEA]";
  };
  // Largura e altura fixas: "7,0", "10,0" e "-" ocupam a mesma caixa.
  const caixaNota = "inline-flex items-center justify-center w-[52px] h-8 rounded-lg font-extrabold tabular-nums";

  const ehAee = criarVerificadorAee(cadastroAee ?? [], turma);
  const totalAee = alunos.filter(a => !/transferi|remanej/.test(a.situacao?.toLowerCase() ?? '') && ehAee(a.nome)).length;

  const faixas = [
    { rot: '9 a 10', cor: '#4CC785', n: comNota.filter(a => (a.nota as number) >= 9).length },
    { rot: '7 a 8,9', cor: '#B5E48C', n: comNota.filter(a => (a.nota as number) >= NOTA_APROVACAO && (a.nota as number) < 9).length },
    { rot: '3 a 6,9', cor: '#F08A3C', n: comNota.filter(a => (a.nota as number) >= 3 && (a.nota as number) < NOTA_APROVACAO).length },
    { rot: 'abaixo de 3', cor: '#F1695D', n: comNota.filter(a => (a.nota as number) < 3).length },
  ];

  return (
    <div className="flex flex-col h-full bg-background relative" id="report-content">
      <div className="px-4 pt-3 pb-3 print:hidden">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xl font-extrabold tracking-tight text-on-surface">Notas</h2>
          {view === "notas" && alunos.length > 0 && saved && (
            <span className="flex items-center gap-1 text-[11px] font-extrabold text-[#10289E] bg-[#EFF6FF] px-2.5 py-1.5 rounded-full">
              <Check className="w-3.5 h-3.5" aria-hidden /> Salvo
            </span>
          )}
        </div>

        <div className="flex w-full p-1 bg-surface-container rounded-2xl mb-3">
          {[["notas", "Notas"], ["desempenho", "Desempenho"], ["grafico", "Gráfico"]].map(([v, l]) => (
            <button key={v} onClick={() => setView(v as any)}
              className={cn("flex-1 h-10 text-center rounded-[10px] text-[13px] transition-all",
                view === v ? "bg-white text-primary font-extrabold shadow-sm" : "bg-transparent text-on-surface-variant font-semibold")}>
              {l}
            </button>
          ))}
        </div>

        {view !== "grafico" && (
          <div className="mb-3 flex flex-col gap-2">
            <div className="flex gap-1.5" role="group" aria-label="Série">
              {series.map(s => (
                <button key={s} onClick={() => { if (s !== serieAtual) setTurma(TURMAS.find(t => t.charAt(0) === s)!); }}
                  aria-pressed={serieAtual === s}
                  className={cn("flex-1 h-9 rounded-full text-[13px] border transition-all",
                    serieAtual === s ? "border-[#10289E] text-[#10289E] bg-[#EFF6FF] font-extrabold" : "border-[#CBD5E1] bg-white text-on-surface-variant font-bold")}>
                  {s}º ano
                </button>
              ))}
            </div>
            <div className="flex gap-1.5" role="group" aria-label="Turma">
              {TURMAS.filter(t => t.charAt(0) === serieAtual).map(t => (
                <button key={t} onClick={() => setTurma(t)}
                  aria-pressed={turma === t}
                  className={cn("flex-1 h-11 rounded-xl text-[14px] tracking-tight transition-all active:scale-95",
                    turma === t
                      ? "bg-gradient-to-b from-[#10289E] to-[#0A146E] text-white font-extrabold shadow-[0_6px_14px_rgba(16,40,158,0.3)]"
                      : "bg-white border border-[#E2E8F0] text-on-surface font-bold")}>
                  {t}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex p-[3px] h-11 bg-surface-container rounded-xl">
          {[1, 2, 3, 4].map(b => (
            <button key={b} onClick={() => setBimestre(b as any)}
              className={cn("flex-1 text-center rounded-[9px] text-[13px] transition-all",
                bimestre === b ? "bg-[#10289E] text-white font-extrabold" : "bg-transparent text-on-surface-variant font-bold")}>
              {b}º Bim
            </button>
          ))}
        </div>
      </div>

      {view === "notas" && (
        <div className="mx-4 mt-3.5 bg-[#0A146E] text-white rounded-[20px] p-4 flex flex-col gap-3.5 print:hidden">
          {alunos.length > 0 && (
            <div className="flex gap-2.5">
              <div className="flex-1">
                <p className="text-xs text-[#BFDBFE]">Média da turma</p>
                <p className="text-[30px] font-extrabold tracking-tight leading-tight">{mediaTurma !== null ? mediaTurma.toFixed(1).replace(".", ",") : "—"}</p>
              </div>
              <div className="flex-1">
                <p className="text-xs text-[#BFDBFE]">Aprovados</p>
                <p className="text-[30px] font-extrabold tracking-tight leading-tight text-[#F2B632]">{aprovados}<span className="text-base text-[#BFDBFE]">/{comNota.length}</span></p>
              </div>
              <div className="flex-1">
                <p className="text-xs text-[#BFDBFE]">Transferidos</p>
                <p className="text-[30px] font-extrabold tracking-tight leading-tight">{transferidosTotal}</p>
              </div>
            </div>
          )}
          {comNota.length > 0 && (
            <div>
              <div
                className="flex h-2 rounded-full overflow-hidden bg-white/10"
                role="img"
                aria-label={`Distribuição das notas: ${faixas.filter(f => f.n > 0).map(f => `${f.n} de ${f.rot}`).join(', ')}`}
              >
                {faixas.map(f => f.n > 0 && <span key={f.rot} style={{ width: `${(f.n / comNota.length) * 100}%`, background: f.cor }} />)}
              </div>
              <p className="mt-2 flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-[#BFDBFE] tabular-nums">
                {faixas.map(f => f.n > 0 && (
                  <span key={f.rot} className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full" style={{ background: f.cor }} aria-hidden="true" />
                    {f.rot} <b className="text-white font-extrabold">{f.n}</b>
                  </span>
                ))}
              </p>
            </div>
          )}
          <div className="flex gap-2">
            <button onClick={() => setShowImport(true)}
              className="flex-1 h-[46px] bg-[#F2B632] text-[#2B1F00] rounded-[13px] text-sm font-extrabold active:scale-95 transition-all flex items-center justify-center gap-2">
              <Upload className="w-[18px] h-[18px]" /> Carregar PDF
            </button>
            <button onClick={() => { setShowExcel(true); setExcelTurmas([]); setExcelMsg(null); }}
              className="h-[46px] px-3.5 border border-white/35 text-white rounded-[13px] text-[13px] font-bold active:scale-95 transition-all flex items-center justify-center gap-1.5">
              <Upload className="w-4 h-4" /> Importar
            </button>
            {alunos.length > 0 && !isLoading && (
              <button
                onClick={() => exportarNotasTurma(turma, bimestre, paraExcel(alunos))}
                aria-label="Baixar Excel das notas"
                className="h-[46px] px-3.5 border border-white/35 text-white rounded-[13px] text-[13px] font-bold active:scale-95 transition-all flex items-center justify-center gap-1.5"
              >
                <FileDown className="w-4 h-4" /> Excel
              </button>
            )}
            {alunos.length > 0 && !saved && (
              <button onClick={handleSalvar} disabled={isSaving}
                className="h-[46px] px-3.5 bg-white text-[#0A146E] rounded-[13px] text-[13px] font-extrabold active:scale-95 transition-all flex items-center justify-center gap-1.5">
                <Save className="w-4 h-4" /> {isSaving ? "Salvando..." : "Salvar"}
              </button>
            )}
            {alunos.length > 0 && (
              <button
                onClick={gerarPdfSimaed}
                disabled={gerandoPdf}
                aria-label="Baixar PDF das notas"
                className="w-[46px] h-[46px] border border-white/35 text-white rounded-[13px] active:scale-95 transition-all flex items-center justify-center disabled:opacity-50"
              >
                {gerandoPdf ? <Loader2 className="w-[18px] h-[18px] animate-spin" /> : <span className="text-[11px] font-extrabold">PDF</span>}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="p-4 pb-20">
        {view === "notas" && (
          <div className="print:hidden">
            <div className="mb-3">
              <button type="button" onClick={baixarExcelTodas} disabled={baixandoTodas} aria-busy={baixandoTodas}
                className="w-full min-h-11 px-3 py-2 rounded-xl bg-[#10289E] text-white text-[13px] font-extrabold flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-60">
                {baixandoTodas
                  ? <><Loader2 className="w-4 h-4 animate-spin" aria-hidden /> Montando o Excel das {TURMAS.length} turmas...</>
                  : <><FileDown className="w-4 h-4" aria-hidden /> Excel das notas ({TURMAS.length} turmas)</>}
              </button>
              <button type="button" onClick={gerarPdfTodas} disabled={gerandoPdfTodas} aria-busy={gerandoPdfTodas}
                className="mt-2 w-full min-h-11 px-3 py-2 rounded-xl bg-[#10289E] text-white text-[13px] font-extrabold flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-60">
                {gerandoPdfTodas
                  ? <><Loader2 className="w-4 h-4 animate-spin" aria-hidden /> Montando o PDF das {TURMAS.length} turmas...</>
                  : <><FileDown className="w-4 h-4" aria-hidden /> PDF das notas ({TURMAS.length} turmas)</>}
              </button>
              {avisoTodas && <p role="alert" className="mt-1.5 text-xs font-semibold text-[#B42318]">{avisoTodas}</p>}
              <button type="button" onClick={sincronizarNomesDasNotas} disabled={sincNomes.busy} aria-busy={sincNomes.busy}
                className="mt-2 w-full min-h-11 px-3 py-2 rounded-xl border border-[#10289E] bg-white text-[#10289E] text-[13px] font-extrabold flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-60">
                {sincNomes.busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <RefreshCw className="w-4 h-4" aria-hidden />}
                Sincronizar nomes das Notas com o cadastro
              </button>
              {sincNomes.msg && <p role="status" className="mt-1.5 text-xs font-semibold text-[#10289E]">{sincNomes.msg}</p>}
            </div>
            <BaixarListasImpressa bimestre={bimestre} />
            <div key={bimestre}><ImagensTodasTurmas bimestre={bimestre} /></div>
            <button type="button" onClick={atualizarProvas}
              className="mb-3 w-full h-11 rounded-xl border border-[#10289E] bg-white text-[#10289E] text-[13px] font-extrabold flex items-center justify-center gap-2 active:scale-95 transition-all">
              <RefreshCw className="w-4 h-4" aria-hidden />
              {painelProvas ? `Atualizar avaliação da ${turma}` : `Quem já fez a avaliação da ${turma}`}
            </button>
            {painelProvas && (
              <div key={`${turma}-${bimestre}-${painelProvas.vez}`}>
                <PainelProvasTurma turma={turma} bimestre={bimestre} onFechar={() => setConsultaProvas(null)} />
              </div>
            )}
          </div>
        )}
        {isLoading ? (
          <div className="text-center p-10 text-gray-500">Carregando...</div>
        ) : view === "notas" ? (
          alunos.length > 0 ? (
            <>
              {syncMsg && <div className="mb-2 text-xs text-center text-blue-600 font-semibold">{syncMsg}</div>}
              <div className="bg-white rounded-[20px] border border-[#E2E8F0] shadow-[0_1px_2px_rgba(10,20,110,0.05)]">
                {/* Header da lista */}
                <div className="sticky top-0 z-[5] flex items-center px-3.5 py-2.5 bg-[#F1F5F9] rounded-t-[19px] border-b border-[#E2E8F0] text-[11px] font-extrabold tracking-[0.06em] text-on-surface-variant">
                  <span className="w-6 shrink-0">Nº</span>
                  <span className="flex-1">ALUNO</span>
                  <span className="w-12 text-center">FALTAS</span>
                  <span className="w-16 flex justify-end"><span className="w-[52px] text-center">NOTA</span></span>
                </div>
                {saved && (
                  <p className="px-3.5 pt-2 text-xs text-on-surface-variant print:hidden">Toque em uma nota para editar.</p>
                )}
                {totalAee > 0 && (
                  <p className="px-3.5 py-2 text-xs font-bold text-purple-700">
                    {totalAee === 1 ? '1 aluno AEE' : `${totalAee} alunos AEE`} em destaque roxo.
                  </p>
                )}
                {cadastroAee === undefined && (
                  <p role="alert" className="px-3.5 pt-2 text-xs font-semibold text-[#B42318] print:hidden">Não consegui carregar a lista de alunos AEE. Recarregue a página.</p>
                )}
                <div className="flex flex-col divide-y divide-surface-container rounded-b-[19px] overflow-hidden">
                  {alunos.map(aluno => {
                    const transferido = /transferi|remanej/.test(aluno.situacao?.toLowerCase() ?? '');
                    const aee = !transferido && ehAee(aluno.nome);
                    const status = !transferido && aluno.nota !== null ? getStatus(aluno.nota!) : null;
                    return (
                      <div key={aluno.nome}>
                      <div className={cn("px-3.5 py-3 flex items-center gap-1", aee && "bg-purple-50 print:[print-color-adjust:exact]")}>
                        <span className="text-xs text-on-surface-variant w-6 shrink-0 tabular-nums">{aluno.num}</span>
                        <span className="flex-1 min-w-0 flex flex-col">
                          <span className={cn("text-sm font-bold leading-snug", transferido ? "text-on-surface-variant line-through" : "text-on-surface")}>{formatarNome(aluno.nome)}{aee && (
                            <span className="ml-1.5 inline-block align-middle text-[10px] leading-4 font-extrabold px-1.5 rounded-full bg-purple-700 text-white">AEE</span>
                          )}</span>
                          {transferido ? (
                            <span className="text-[11px] text-[#B42318] font-semibold">{situacaoAbrev(aluno.situacao)}{aluno.data_situacao ? ` · ${aluno.data_situacao}` : ''}</span>
                          ) : status && status.text !== "Aprovado" ? (
                            <span className="text-[11px] text-on-surface-variant">{status.text}</span>
                          ) : null}
                        </span>
                        <span className="w-12 text-center text-[13px] text-on-surface-variant shrink-0">
                          {transferido ? '-' : (aluno.faltas ?? 0)}
                        </span>
                        <span className="w-16 flex justify-end shrink-0">
                          {transferido ? (
                            <span className={cn(caixaNota, "text-[11px] text-on-surface-variant bg-[#E2E8F0]")}>{situacaoAbrev(aluno.situacao)}</span>
                          ) : saved ? (
                            <button type="button" data-nota={chaveEdicao(aluno.nome)}
                              onClick={() => setEditando(chaveEdicao(aluno.nome))}
                              aria-expanded={editando === chaveEdicao(aluno.nome)}
                              aria-label={`Editar nota de ${formatarNome(aluno.nome)}: ${aluno.nota === null ? 'sem nota' : fmtNota(aluno.nota)}`}
                              className="-my-1.5 py-1.5 rounded-lg group focus-visible:outline-none">
                              <span className={cn(caixaNota, "text-sm cursor-pointer group-hover:ring-2 group-hover:ring-[#10289E]/40 group-focus-visible:ring-2 group-focus-visible:ring-[#10289E]", notaChip(aluno.nota))}>{fmtNota(aluno.nota)}</span>
                            </button>
                          ) : (
                            <span className={cn(caixaNota, "text-sm", notaChip(aluno.nota))}>{fmtNota(aluno.nota)}</span>
                          )}
                        </span>
                      </div>
                      {saved && !transferido && editando === chaveEdicao(aluno.nome) && (
                        <EditorNota aluno={formatarNome(aluno.nome)} notaAtual={aluno.nota}
                          onSalvar={nota => salvarEdicao(aluno.nome, nota)}
                          onCancelar={() => fecharEdicao(chaveEdicao(aluno.nome))} />
                      )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          ) : (
            <div className="text-center p-10 text-gray-500">Nenhum dado. Carregue um PDF do Simaed.</div>
          )
        ) : view === "desempenho" ? (
          desempenho.length > 0 ? (
            <div className="bg-white rounded-[20px] border border-[#E2E8F0] overflow-hidden shadow-[0_1px_2px_rgba(10,20,110,0.05)]">
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="bg-[#F1F5F9] border-b border-[#E2E8F0]">
                      <th className="px-2 py-2.5 text-left text-[11px] font-extrabold tracking-wide text-on-surface-variant">N</th>
                      <th className="px-2 py-2.5 text-left text-[11px] font-extrabold tracking-wide text-on-surface-variant">Nome</th>
                      <th className="px-1 py-2.5 text-center text-[11px] font-extrabold tracking-wide text-on-surface-variant">1B</th>
                      <th className="px-1 py-2.5 text-center text-[11px] font-extrabold tracking-wide text-on-surface-variant">2B</th>
                      <th className="px-1 py-2.5 text-center text-[11px] font-extrabold tracking-wide text-on-surface-variant">3B</th>
                      <th className="px-1 py-2.5 text-center text-[11px] font-extrabold tracking-wide text-on-surface-variant">4B</th>
                      <th className="px-1 py-2.5 text-center text-[11px] font-extrabold tracking-wide text-on-surface-variant">Med</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {desempenho.map(aluno => {
                      const media = aluno.media;
                                            return (
                        <tr key={aluno.nome} className="hover:bg-gray-50/50">
                          <td className="px-2 py-2.5 text-on-surface-variant tabular-nums">{aluno.num}</td>
                          <td className="px-2 py-2.5 font-bold text-on-surface max-w-[130px] leading-snug">{formatarNome(aluno.nome)}</td>
                          <td className="px-1 py-2.5 text-center text-on-surface font-semibold tabular-nums">{fmtNota(aluno.b1)}</td>
                          <td className="px-1 py-2.5 text-center text-on-surface font-semibold tabular-nums">{fmtNota(aluno.b2)}</td>
                          <td className="px-1 py-2.5 text-center text-on-surface font-semibold tabular-nums">{fmtNota(aluno.b3)}</td>
                          <td className="px-1 py-2.5 text-center text-on-surface font-semibold tabular-nums">{fmtNota(aluno.b4)}</td>
                          <td className="px-1 py-2.5 text-center"><span className={cn("inline-block w-11 text-xs font-extrabold py-1 rounded-lg tabular-nums", notaChip(media))}>{fmtNota(media)}</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="text-center p-10 text-gray-500">Nenhum dado. Carregue os PDFs dos bimestres primeiro.</div>
          )
        ) : (
          grafico.length > 0 ? (
            <div className="bg-white rounded-[20px] border border-[#E2E8F0] p-4 shadow-[0_1px_2px_rgba(10,20,110,0.05)]">
              <h3 className="text-sm font-extrabold text-on-surface mb-4">Média por turma · {bimestre}º bimestre</h3>
              <div className="overflow-x-auto">
                <svg width={grafico.length * (BAR_W + GAP) + 40} height={BAR_H + 40}>
                  {grafico.map((item, i) => {
                    const x = 20 + i * (BAR_W + GAP);
                    const barH = (item.media / 10) * BAR_H;
                    const y = BAR_H - barH;
                    return (
                      <g key={item.turma}>
                        <rect x={x} y={y} width={BAR_W} height={barH} fill={getBarColor(item.media)} rx={5} />
                        <text x={x + BAR_W / 2} y={y - 4} textAnchor="middle" fontSize={10} fill="#0F172A" fontWeight="bold">
                          {item.media.toFixed(1).replace(".", ",")}
                        </text>
                        <text x={x + BAR_W / 2} y={BAR_H + 14} textAnchor="middle" fontSize={10} fill="#64748B">
                          {item.turma}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5 mt-3 text-xs text-on-surface-variant">
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-[#10289E] inline-block" /> 7 ou mais</span>
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-[#E07B1A] inline-block" /> 3 a 6,9</span>
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-[#C2352B] inline-block" /> abaixo de 3</span>
              </div>
            </div>
          ) : (
            <div className="text-center p-10 text-gray-500">Nenhum dado. Carregue PDFs das turmas primeiro.</div>
          )
        )}
      </div>

      {showExcel && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white p-6 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-2">
              <h3 className="text-lg font-bold">Importar notas do Diário (Excel)</h3>
              <button onClick={() => setShowExcel(false)}><X /></button>
            </div>
            <p className="text-xs text-gray-500 mb-3">
              Selecione de uma vez os arquivos <b>Notas-3BM-….xlsx</b> de todas as turmas (os mesmos lançados no Simaed).
              Se houver várias versões da mesma turma, vale a mais recente. Situação e faltas já cadastradas são mantidas.
            </p>
            <input type="file" multiple accept=".xlsx" onChange={handleExcelFiles} disabled={excelBusy}
              className="w-full p-3 border border-gray-300 rounded-xl mb-3" />
            {excelBusy ? <Loader2 className="w-6 h-6 animate-spin mx-auto text-blue-600" /> : null}
            {excelTurmas.length > 0 && (
              <>
                <table className="w-full text-sm mb-3">
                  <thead><tr className="text-left text-xs text-gray-500"><th>Turma</th><th>Bim</th><th>Alunos</th><th>Com nota</th><th>Arquivo</th></tr></thead>
                  <tbody>
                    {excelTurmas.map(t => (
                      <tr key={t.turma + t.bimestre} className="border-t">
                        <td className="font-bold">{t.turma}</td><td>{t.bimestre}º</td><td>{t.alunos.length}</td>
                        <td>{t.alunos.filter(a => a.nota !== null).length}</td>
                        <td className="text-[10px] text-gray-500 truncate max-w-[140px]">{t.arquivo}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <button onClick={salvarExcel} disabled={excelBusy}
                  className="w-full py-3 bg-[#0A146E] hover:bg-[#10289E] text-white rounded-xl font-bold disabled:opacity-50">
                  Salvar {excelTurmas.length} turma(s)
                </button>
              </>
            )}
            {excelMsg && <p className="text-sm mt-3 whitespace-pre-line text-gray-700">{excelMsg}</p>}
          </div>
        </div>
      )}

      {showImport && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white p-6 rounded-2xl w-full max-w-lg">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-lg font-bold">Carregar PDF -- Turma {turma} | {bimestre}o Bim</h3>
              <button onClick={() => setShowImport(false)}><X /></button>
            </div>
            {isProcessing ? (
              <div className="text-center py-10">
                <Loader2 className="w-8 h-8 animate-spin mx-auto mb-3 text-blue-600" />
                <p className="text-lg font-bold">Analisando PDF...</p>
                <p className="text-sm text-gray-500">Extraindo notas, situacao e faltas...</p>
              </div>
            ) : (
              <input type="file" accept="application/pdf" onChange={handleFileUpload}
                className="w-full p-3 border border-gray-300 rounded-xl" />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
