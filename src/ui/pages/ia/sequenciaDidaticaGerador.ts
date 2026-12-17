// Orquestração da geração de uma Sequência Didática via IA: monta o prompt,
// chama a Claude, faz o parsing do JSON e busca as imagens ilustrativas de
// cada Situação de Aprendizagem e Estação. Compartilhado entre o Gerador de
// Sequência genérico e a aba dedicada de Esportes de Invasão.

import { chamarClaudeProxy } from "../../../utils/claudeProxy";
import { buscarReferenciaVideo } from "../../../data/referenciaVideosHandebol";
import type { Estacao, Sequencia } from "./sequenciaDidaticaTypes";
import { buscarImagemPexels, baixarImagemBase64 } from "./sequenciaDidaticaImagens";
import { BNCC_EF_ANOS_FINAIS } from "../../../data/bnccEducacaoFisicaData";
import { diagramaDodgeBallPng } from "./diagramasDodgeBall";
import type { ImagemFixaPorTitulo } from "./sequenciaDidaticaConteudosProntos";
import { termoObrigatorioImagem } from "./sequenciaDidaticaHelpers";

// Referência BNCC por grupo de série.
const BNCC_POR_SERIE: Record<string, string> = {
  "6º ano": "EF67EF01, EF67EF02, EF67EF03, EF67EF04, EF67EF05, EF67EF06, EF67EF07, EF67EF08, EF67EF09, EF67EF10, EF67EF11, EF67EF12, EF67EF13, EF67EF14",
  "7º ano": "EF67EF01, EF67EF02, EF67EF03, EF67EF04, EF67EF05, EF67EF06, EF67EF07, EF67EF08, EF67EF09, EF67EF10, EF67EF11, EF67EF12, EF67EF13, EF67EF14",
  "6º e 7º": "EF67EF01, EF67EF02, EF67EF03, EF67EF04, EF67EF05, EF67EF06, EF67EF07, EF67EF08, EF67EF09, EF67EF10, EF67EF11, EF67EF12, EF67EF13, EF67EF14",
  "8º ano": "EF89EF01, EF89EF02, EF89EF03, EF89EF04, EF89EF05, EF89EF06, EF89EF07, EF89EF08, EF89EF09, EF89EF10, EF89EF11, EF89EF12, EF89EF13, EF89EF14",
  "9º ano": "EF89EF01, EF89EF02, EF89EF03, EF89EF04, EF89EF05, EF89EF06, EF89EF07, EF89EF08, EF89EF09, EF89EF10, EF89EF11, EF89EF12, EF89EF13, EF89EF14",
  "8º e 9º": "EF89EF01, EF89EF02, EF89EF03, EF89EF04, EF89EF05, EF89EF06, EF89EF07, EF89EF08, EF89EF09, EF89EF10, EF89EF11, EF89EF12, EF89EF13, EF89EF14",
  "1º EM": "EM13LGG001, EM13LGG002, EM13LGG003, EM13LGG401, EM13LGG402, EM13LGG403, EM13LGG404",
  "2º EM": "EM13LGG001, EM13LGG002, EM13LGG003, EM13LGG401, EM13LGG402, EM13LGG403, EM13LGG404",
  "3º EM": "EM13LGG001, EM13LGG002, EM13LGG003, EM13LGG401, EM13LGG402, EM13LGG403, EM13LGG404",
  "1º e 2º EM": "EM13LGG001, EM13LGG002, EM13LGG003, EM13LGG401, EM13LGG402, EM13LGG403, EM13LGG404",
};

export interface GerarSequenciaParams {
  tema: string;
  serie: string;
  turmas: string;
  aulasPrevistas: string;
  recursos: string;
  numSituacoes: string;
  incluirEstacoes: boolean;
  fundamentos: string;
  // Opcional: quando informado, organiza as situações de aprendizagem em
  // semanas (recomendação da coordenação pedagógica) — cada semana com sua
  // própria numeração de situações reiniciando em 1. Quando omitido (ex: aba
  // de Esportes de Invasão), mantém o comportamento antigo, sem semanas.
  quantidadeSemanas?: string;
  // Opcional: regras/roteiro próprios do professor (ver
  // sequenciaDidaticaConteudosProntos.ts) que a IA deve seguir fielmente.
  contextoProfessor?: string;
  // Opcional: códigos BNCC permitidos (já para o bloco de anos da série).
  habilidadesPermitidas?: string[];
  // Opcional: diagramas desenhados pelo app (no lugar de foto) por título de
  // situação, e exigência de foto que cite o esporte (sem foto aleatória).
  imagensFixas?: ImagemFixaPorTitulo[];
  fotoExata?: boolean;
}

export async function gerarSequenciaComIA(params: GerarSequenciaParams): Promise<Sequencia> {
  const { tema, serie, turmas, aulasPrevistas, recursos, numSituacoes, incluirEstacoes, fundamentos, quantidadeSemanas, contextoProfessor, habilidadesPermitidas, imagensFixas, fotoExata } = params;
  const semanas = quantidadeSemanas ? parseInt(quantidadeSemanas, 10) : undefined;
  const habilidadesBncc = BNCC_POR_SERIE[serie] || BNCC_POR_SERIE["6º e 7º"];
  const fundamentosList = fundamentos.split(",").map((f) => f.trim()).filter(Boolean);

  // Para fundamentos de handebol com vídeo próprio já analisado, ancora o
  // passo a passo da IA na técnica real do professor em vez de texto genérico.
  const referenciasVideoBrutas = incluirEstacoes && tema.toLowerCase().includes("handebol")
    ? fundamentosList
        .map((f) => buscarReferenciaVideo(f))
        .filter((r): r is NonNullable<typeof r> => r !== null)
    : [];
  const fontesVistas = new Set<string>();
  const referenciasVideo = referenciasVideoBrutas.filter((r) => {
    if (fontesVistas.has(r.descricaoTecnica)) return false;
    fontesVistas.add(r.descricaoTecnica);
    return true;
  });

  const prompt = `Você é um professor de Educação Física experiente do estado do Acre, Brasil. Crie uma sequência didática completa no padrão oficial da SEEDUC/AC para:

Tema: ${tema}
Série: ${serie}
Turmas: ${turmas || "a definir"}
Aulas previstas: ${aulasPrevistas}
Recursos: ${recursos || "materiais básicos"}
${semanas ? `Número de situações de aprendizagem POR SEMANA: ${numSituacoes}` : `Número de situações de aprendizagem: ${numSituacoes}`}

${contextoProfessor ? `MATERIAL DO PROFESSOR (prioridade máxima — as situações de aprendizagem devem seguir estas regras e este roteiro):\n${contextoProfessor}\n\n` : ""}IMPORTANTE — Use SOMENTE habilidades BNCC para ${serie}: ${habilidadesBncc}
Selecione as que se relacionam com o tema "${tema}". Use os códigos exatos.

TERMINOLOGIA: use sempre "Futsal". NUNCA use o termo "futebol de salão" (nome antigo, em desuso) em nenhum campo do texto.

Para imageQuery de cada situação, siga ESTAS REGRAS:
1. TODA query deve conter a modalidade/esporte do tema "${tema}" traduzida para inglês (ex: "martial arts", "combat sports", "volleyball", "handball"), MAIS a atividade específica daquela situação. Nunca gere uma query só com a atividade sem a modalidade — isso faz a busca de imagem trazer fotos de outro esporte ou de assunto nenhum a ver (ex: sem a modalidade, uma situação sobre um aluno narrando/arbitrando pode trazer foto de balé). Isso vale inclusive para atividades adaptadas ou mais abstratas.
2. FAIXA ETÁRIA obrigatória nas queries conforme a série:
   - 6º e 7º ano (11-13 anos): use "middle school kids", "young students age 12", "children"
   - 8º e 9º ano (13-15 anos): use "high school students", "teenagers age 14", "teen athletes"
   - Ensino Médio: use "high school athletes", "young adults sports"
   A série atual é: ${serie}
3. Descreva a ATIVIDADE ESPECÍFICA de cada situação, sempre junto com a modalidade (regra 1). Ex., para tema "Lutas":
   - 6º/7º aquecimento → "middle school kids martial arts warm up gym"
   - 6º/7º fundamentos → "young students martial arts grappling practice"
   - 8º/9º atividade adaptada (aluno narrador) → "teenagers cheering martial arts match sideline"
   - 8º/9º fundamentos → "teen athletes martial arts training"
4. NUNCA repita a mesma query em situações diferentes
${semanas ? `
ORGANIZAÇÃO EM SEMANAS (recomendação da coordenação pedagógica): distribua as situações de aprendizagem em ${semanas} semana${semanas > 1 ? "s" : ""}, com ${numSituacoes} situações em CADA semana (total de ${semanas * parseInt(numSituacoes, 10)} situações). Em cada situação, preencha o campo "semana" (1 a ${semanas}) indicando a qual semana ela pertence, e o campo "numero" REINICIA em 1 a cada nova semana (ex: semana 1 tem situações numero 1,2,3...; semana 2 volta a numero 1,2,3...). Distribua o conteúdo de forma progressiva ao longo das semanas (ex: 1ª semana pode trazer problematização/leitura/introdução, semanas seguintes aprofundam com prática e avaliação), coerente com o tema e a quantidade de aulas previstas.
` : ""}${incluirEstacoes && fundamentosList.length > 0 ? `
ORGANIZAÇÃO POR ESTAÇÕES (ESPORTE DE INVASÃO): esta sequência também deve trazer um circuito de estações de treino, com UMA ESTAÇÃO PARA CADA FUNDAMENTO listado a seguir, na mesma ordem: ${fundamentosList.join(", ")}.
Para cada estação, gere no campo "estacoes":
- "numero": posição da estação (1, 2, 3...)
- "fundamento": o nome do fundamento (exatamente um dos listados acima)
- "objetivo": o que o aluno desenvolve nessa estação
- "passoAPasso": passo a passo prático da estação, numerado e separado por \\n (ex: "Passo 1: organize...\\nPasso 2: ...\\nPasso 3: critério de rotação para a próxima estação..."), incluindo organização do espaço/material e execução
- "imageQuery": segue EXATAMENTE as mesmas regras 1 e 2 acima (modalidade do tema + faixa etária da série ${serie} + a atividade específica da estação), em inglês
${referenciasVideo.length > 0 ? `
MATERIAL REAL DO PROFESSOR (prioridade máxima): para os fundamentos abaixo, o professor já tem vídeos próprios com a técnica que ensina. NÃO invente uma técnica genérica diferente — o "passoAPasso" dessas estações deve ser fiel a esta referência, apenas adaptando a redação para o formato de passo a passo com organização de turma/material:
${referenciasVideo.map((r) => `• (fonte: ${r.fonteVideo})\n  ${r.descricaoTecnica}`).join("\n")}
Para os demais fundamentos da lista que não têm material real listado acima, use conhecimento pedagógico padrão normalmente.
` : ""}` : ""}
Responda SOMENTE com JSON puro, sem markdown, sem texto antes ou depois.
{"objetivos":"...","habilidades":[{"codigo":"EF__EF__","descricao":"descrição completa"},{"codigo":"EF__EF__","descricao":"..."},{"codigo":"EF__EF__","descricao":"..."}],"objetos_conhecimento":["...","...","..."],"aquecimento":"descrição detalhada em 2 parágrafos separados por \\n","situacoes":[{${semanas ? `"semana":1,` : ""}"numero":1,"titulo":"...","objetivo":"...","desenvolvimento":"etapas detalhadas separadas por \\n","adaptacao":"...","imageQuery":"query única e específica desta situação em inglês"}]${incluirEstacoes && fundamentosList.length > 0 ? `,"estacoes":[{"numero":1,"fundamento":"...","objetivo":"...","passoAPasso":"Passo 1: ...\\nPasso 2: ...","imageQuery":"query única e específica desta estação em inglês"}]` : ""},"valores_atitudinais":"...","instrumentos_avaliacao":"...","recursos":"...","referencias":["ACRE. Ref 1.","Ref 2.","Ref 3."]}`;

  const texto = await chamarClaudeProxy(prompt);
  const start = texto.indexOf("{"); const end = texto.lastIndexOf("}");
  if (start === -1) throw new Error("Resposta inesperada da API");
  const seq: Sequencia = JSON.parse(texto.slice(start, end + 1));

  // A IA acerta os códigos mas costuma errar o texto da habilidade (ex.: dizia
  // que EF67EF01 era "ginástica geral"). Troca pela redação oficial da BNCC.
  const bloco = /^[67]/.test(serie) ? "67" : /^[89]/.test(serie) ? "89" : null;
  if (bloco && Array.isArray(seq.habilidades)) {
    const oficiais = new Map(BNCC_EF_ANOS_FINAIS[bloco].map((h) => [h.codigo, h.texto]));
    seq.habilidades = seq.habilidades.map((h) => {
      const codigo = (h.codigo ?? "").trim().toUpperCase();
      const textoOficial = oficiais.get(codigo);
      return textoOficial ? { ...h, codigo, descricao: textoOficial } : h;
    });
    if (habilidadesPermitidas && habilidadesPermitidas.length > 0) {
      const filtradas = seq.habilidades.filter((h) => habilidadesPermitidas.includes(h.codigo));
      // Se a IA não acertou nenhuma, completa com as permitidas (texto oficial).
      seq.habilidades = filtradas.length > 0
        ? filtradas
        : habilidadesPermitidas
            .filter((c) => oficiais.has(c))
            .map((c) => ({ codigo: c, descricao: oficiais.get(c)! }));
    }
  }

  const termoObrigatorio = termoObrigatorioImagem(tema);

  const situacoesComImg = await Promise.all(
    seq.situacoes.map(async (s, idx) => {
      const regra = imagensFixas?.find((r) => new RegExp(r.padrao, "i").test(s.titulo ?? ""));
      if (regra) {
        const d = await diagramaDodgeBallPng(regra.diagrama);
        if (d) return { ...s, imageUrl: d.url, imageAuthor: "Diagrama: Diário EF", imageBase64: d.base64, imageType: d.contentType };
      }
      const img = await buscarImagemPexels(s.imageQuery, idx, termoObrigatorio, fotoExata);
      if (!img) return s;
      const b64 = await baixarImagemBase64(img.url);
      return { ...s, imageUrl: img.url, imageAuthor: img.author, imageBase64: b64?.base64 ?? "", imageType: b64?.contentType ?? "image/jpeg" };
    })
  );

  let estacoesComImg: Estacao[] = [];
  if (seq.estacoes && seq.estacoes.length > 0) {
    estacoesComImg = await Promise.all(
      seq.estacoes.map(async (es, idx) => {
        const img = await buscarImagemPexels(es.imageQuery, situacoesComImg.length + idx, termoObrigatorio);
        if (!img) return es;
        const b64 = await baixarImagemBase64(img.url);
        return { ...es, imageUrl: img.url, imageAuthor: img.author, imageBase64: b64?.base64 ?? "", imageType: b64?.contentType ?? "image/jpeg" };
      })
    );
  }

  return { ...seq, situacoes: situacoesComImg, estacoes: estacoesComImg };
}
