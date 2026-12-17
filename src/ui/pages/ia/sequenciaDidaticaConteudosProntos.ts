// Conteúdos "prontos" do Gerador de Sequência Didática: jogos/modalidades que
// não estão no Plano de Curso oficial, mas que o professor quer trabalhar com
// regras e roteiro próprios. Ao escolher um deles, a tela pré-preenche tema,
// recursos, aulas e semanas, e as regras entram no prompt para a IA seguir à
// risca (em vez de inventar regras genéricas).

import type { ChaveDiagramaDodgeBall } from "./diagramasDodgeBall";

export interface ImagemFixaPorTitulo {
  /** Expressão regular (sem acento não é garantido) testada no título da situação. */
  padrao: string;
  diagrama: ChaveDiagramaDodgeBall;
}

export interface ConteudoPronto {
  id: string;
  rotulo: string;
  tema: string;
  recursos: string;
  aulasPrevistas: string;
  quantidadeSemanas: string;
  numSituacoes: string;
  // Regras e roteiro que a IA deve seguir fielmente.
  contextoProfessor: string;
  // Diagramas desenhados pelo app no lugar de foto, escolhidos pelo título da
  // situação (a 1ª regra que casar vale). Sem regra casada, busca foto no
  // Pexels, e aceita só foto cuja descrição cite o jogo (`fotoExata`).
  imagensFixas?: ImagemFixaPorTitulo[];
  fotoExata?: boolean;
  // Opcional: códigos BNCC permitidos por bloco de anos ("67" = 6º/7º,
  // "89" = 8º/9º). A IA às vezes anexa habilidades de outros temas; o gerador
  // descarta as que não estão aqui (sem filtro quando o bloco não é listado).
  habilidadesPermitidas?: Partial<Record<"67" | "89", string[]>>;
}

export const CONTEUDOS_PRONTOS: ConteudoPronto[] = [
  {
    id: "dodge-ball-2027",
    rotulo: "Dodge Ball (jogo 2027) — regras do vídeo",
    tema: "Dodge Ball: regras, fundamentos, estratégias e arbitragem, com 6 bolas, linha de ativação e regra de salvar",
    recursos: "6 bolas macias (de borracha leve ou de espuma), cones, coletes de duas cores, apito, giz ou fita para marcação",
    aulasPrevistas: "6",
    quantidadeSemanas: "2",
    numSituacoes: "3",
    imagensFixas: [
      { padrao: "queimar|salvar|queimad", diagrama: "regras" },
      { padrao: "largada|ativa|conhecendo", diagrama: "quadra" },
      { padrao: "festival|avalia", diagrama: "festival" },
      { padrao: "fundament|arremess", diagrama: "fundamentos" },
      { padrao: "estrat|equipe", diagrama: "estrategia" },
    ],
    fotoExata: true,
    habilidadesPermitidas: { "67": ["EF67EF04", "EF67EF05", "EF67EF07"] },
    contextoProfessor: `REGRAS DO DODGE BALL (siga EXATAMENTE estas regras; não invente regras diferentes):
- Quadra de vôlei 18 x 9 m, com as mesmas linhas. A linha de 3 m (de ataque) é a LINHA DE ATIVAÇÃO.
- 6 bolas na linha central (3 de cada lado). Todos os jogadores largam da linha de fundo.
- No apito, cada time só pode pegar as 3 bolas da sua direita. Para poder arremessar, é preciso atravessar a linha de ativação.
- QUEIMADO: é atingido pela bola ou pisa nas linhas/fora da quadra. NÃO existe cemitério (queimado sai do jogo e espera fora).
- SALVAR: se o jogador segura (agarra) a bola arremessada, queima quem arremessou e volta o 1º queimado do seu time.
- Ao ser alvo da bola: bateu na pessoa e caiu = queimado; segurou = elimina o arremessador; bloqueou com a bola na mão = NÃO é queimado.
- Pontos em aberto no vídeo (a definir com a turma, tratar como combinados de turma): tempo de partida, critério de vitória, arremesso na cabeça (sugerir regra de segurança: arremesso na cabeça não queima e o arremessador é advertido).

ROTEIRO SUGERIDO DAS 6 AULAS (50 min cada), 2 semanas com 3 situações por semana:
1. Conhecendo o jogo (apresentação, regras, jogo experimental)
2. Fundamentos: arremessar, segurar e bloquear
3. Largada e linha de ativação
4. Queimar, segurar e salvar
5. Estratégia e trabalho em equipe
6. Festival e avaliação (inclui arbitragem pelos próprios alunos)

HABILIDADES BNCC: para 6º/7º ano, liste SOMENTE EF67EF04, EF67EF05 e EF67EF07 (Esportes); não inclua habilidades de jogos eletrônicos, ginástica, dança, lutas ou aventura. Para 8º/9º ano, liste só habilidades de Esportes de invasão/precisão. Use bolas macias e enfatize segurança.`,
  },
];

export function buscarConteudoPronto(id: string): ConteudoPronto | undefined {
  return CONTEUDOS_PRONTOS.find((c) => c.id === id);
}
