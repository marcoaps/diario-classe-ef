// Diagramas do Dodge Ball desenhados por código (SVG), com as regras do vídeo do
// professor: quadra de vôlei 18 x 9 m, linha de ativação a 3 m da linha central,
// 6 bolas na linha central. Não dependem de foto: saem sempre certos e iguais.
// Proporção 5:3 (a mesma do espaço da imagem no Word da Sequência Didática).

export type ChaveDiagramaDodgeBall = "quadra" | "regras" | "fundamentos" | "estrategia" | "festival";

const FONTE = "Arial, Helvetica, sans-serif";
const AZUL = "#1E63B5";
const VERMELHO = "#D32F2F";
const LARANJA = "#F57C00";

function abrir(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 300" width="1000" height="600" font-family="${FONTE}">`
    + `<rect width="500" height="300" fill="#FFFFFF"/>`;
}

function texto(x: number, y: number, t: string, tam = 12, cor = "#1F2937", peso = "normal", ancora = "middle"): string {
  return `<text x="${x}" y="${y}" font-size="${tam}" fill="${cor}" font-weight="${peso}" text-anchor="${ancora}">${t}</text>`;
}

function bola(cx: number, cy: number, contorno: string): string {
  return `<circle cx="${cx}" cy="${cy}" r="8" fill="${LARANJA}" stroke="${contorno}" stroke-width="3"/>`;
}

function jogador(cx: number, cy: number, cor: string): string {
  return `<circle cx="${cx}" cy="${cy}" r="9" fill="${cor}" stroke="#FFFFFF" stroke-width="2"/>`;
}

/** Quadra 18 x 9 m: linhas de fundo, central, de ativação, as 6 bolas e a largada. */
function svgQuadra(): string {
  const x0 = 40, x1 = 460, y0 = 36, y1 = 246, cx = 250, ativ = 70; // 3 m = 70 px
  const mid = (y0 + y1) / 2;
  let s = abrir();
  s += texto(250, 20, "DODGE BALL — QUADRA E LARGADA", 15, "#0F3D2E", "bold");
  s += `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="#EDBE68" stroke="#FFFFFF" stroke-width="4"/>`;
  // linha central e linhas de ativação (3 m da central, pontilhadas)
  s += `<line x1="${cx}" y1="${y0}" x2="${cx}" y2="${y1}" stroke="#FFFFFF" stroke-width="4"/>`;
  for (const x of [cx - ativ, cx + ativ]) {
    s += `<line x1="${x}" y1="${y0}" x2="${x}" y2="${y1}" stroke="#E53935" stroke-width="3" stroke-dasharray="9 6"/>`;
  }
  // 6 bolas na linha central: 3 em cima (pertencem ao time B) e 3 embaixo (time A)
  for (const d of [-72, -42, -12]) s += bola(cx, mid + d, VERMELHO);
  for (const d of [12, 42, 72]) s += bola(cx, mid + d, AZUL);
  // times na linha de fundo
  for (const d of [-80, -50, -20, 20, 50, 80]) {
    s += jogador(x0 + 14, mid + d, AZUL) + jogador(x1 - 14, mid + d, VERMELHO);
  }
  s += texto(x0 + 14, y0 - 6, "TIME A", 11, AZUL, "bold");
  s += texto(x1 - 14, y0 - 6, "TIME B", 11, VERMELHO, "bold");
  // rótulos
  s += texto(cx, y1 + 16, "Linha central: 6 bolas (3 de cada lado)", 12, "#1F2937", "bold");
  s += texto(cx - ativ, y0 + 16, "linha de", 10, "#B71C1C", "bold");
  s += texto(cx - ativ, y0 + 28, "ativação", 10, "#B71C1C", "bold");
  s += texto(cx + ativ, y0 + 16, "linha de", 10, "#B71C1C", "bold");
  s += texto(cx + ativ, y0 + 28, "ativação", 10, "#B71C1C", "bold");
  s += texto(cx, y1 + 31, "Cada time só pega as 3 bolas da sua direita. Só arremessa depois de passar a linha de ativação.", 10.5, "#374151");
  s += texto(cx, y1 + 45, "Quadra de vôlei 18 m x 9 m · linha de ativação a 3 m da central · largada: linha de fundo", 10, "#6B7280");
  s += `</svg>`;
  return s;
}

function painelRegra(cx: number, titulo: string, cor: string, cena: string, linhas: string[]): string {
  let s = `<rect x="${cx - 76}" y="44" width="152" height="236" rx="8" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5"/>`;
  s += `<rect x="${cx - 76}" y="44" width="152" height="28" rx="8" fill="${cor}"/>`;
  s += texto(cx, 63, titulo, 13, "#FFFFFF", "bold");
  s += cena;
  linhas.forEach((l, i) => { s += texto(cx, 190 + i * 15, l, 10.5, i === 0 ? "#111827" : "#374151", i === 0 ? "bold" : "normal"); });
  return s;
}

/** Três painéis: queimado, salvar e bloquear (regra do vídeo). */
function svgRegras(): string {
  let s = abrir();
  s += texto(250, 26, "DODGE BALL — QUANDO A BOLA VEM NA SUA DIREÇÃO", 14, "#0F3D2E", "bold");

  // 1) QUEIMADO: a bola bate no jogador (ou ele pisa na linha/fora)
  const c1 = 83;
  let cena1 = jogador(c1 - 42, 130, VERMELHO) + bola(c1 - 14, 130, VERMELHO)
    + `<line x1="${c1 - 6}" y1="130" x2="${c1 + 20}" y2="130" stroke="#6B7280" stroke-width="2" stroke-dasharray="4 3"/>`
    + jogador(c1 + 40, 130, AZUL)
    + `<path d="M ${c1 + 30} 120 L ${c1 + 50} 140 M ${c1 + 50} 120 L ${c1 + 30} 140" stroke="#B71C1C" stroke-width="4" stroke-linecap="round"/>`
    + texto(c1 - 42, 156, "arremessa", 9, "#6B7280") + texto(c1 + 40, 156, "atingido", 9, "#6B7280");
  s += painelRegra(c1, "QUEIMADO", "#C62828", cena1,
    ["Bateu e caiu", "ou pisou na linha / fora", "= sai da quadra", "(não existe cemitério)"]);

  // 2) SALVAR: segurou a bola, queima quem arremessou e volta o 1º queimado
  const c2 = 250;
  let cena2 = jogador(c2 - 42, 130, VERMELHO)
    + `<line x1="${c2 - 30}" y1="130" x2="${c2 + 12}" y2="130" stroke="#6B7280" stroke-width="2" stroke-dasharray="4 3"/>`
    + jogador(c2 + 40, 130, AZUL) + bola(c2 + 40, 130, "#FFFFFF")
    + `<path d="M ${c2 - 52} 120 L ${c2 - 32} 140 M ${c2 - 32} 120 L ${c2 - 52} 140" stroke="#B71C1C" stroke-width="4" stroke-linecap="round"/>`
    + texto(c2 - 42, 156, "queimado", 9, "#B71C1C", "bold") + texto(c2 + 40, 156, "segurou", 9, "#2E7D32", "bold");
  s += painelRegra(c2, "SALVAR", "#2E7D32", cena2,
    ["Segurou a bola", "queima quem arremessou", "e volta o 1º queimado", "do seu time"]);

  // 3) BLOQUEAR: com a bola na mão, a bola bate nela e não queima
  const c3 = 417;
  let cena3 = jogador(c3 - 42, 130, VERMELHO) + bola(c3 - 14, 130, VERMELHO)
    + `<line x1="${c3 - 6}" y1="130" x2="${c3 + 14}" y2="130" stroke="#6B7280" stroke-width="2" stroke-dasharray="4 3"/>`
    + bola(c3 + 28, 130, AZUL) + jogador(c3 + 46, 130, AZUL)
    + `<path d="M ${c3 + 24} 108 L ${c3 + 30} 116 L ${c3 + 40} 102" stroke="#2E7D32" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`
    + texto(c3 - 42, 156, "arremessa", 9, "#6B7280") + texto(c3 + 40, 156, "bloqueou", 9, "#2E7D32", "bold");
  s += painelRegra(c3, "BLOQUEAR", "#1565C0", cena3,
    ["Bloqueou com a bola", "na mão", "= NÃO é queimado", "e segue no jogo"]);

  s += texto(250, 294, "Queimado: atingido pela bola ou pisar nas linhas/fora da quadra. Sem cemitério.", 10, "#6B7280");
  s += `</svg>`;
  return s;
}


const SETA = `<defs><marker id="pt" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="#6B7280"/></marker></defs>`;

function seta(x1: number, y1: number, x2: number, y2: number): string {
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#6B7280" stroke-width="2" stroke-dasharray="4 3" marker-end="url(#pt)"/>`;
}

function cone(cx: number, cy: number): string {
  return `<path d="M ${cx - 9} ${cy + 9} L ${cx} ${cy - 10} L ${cx + 9} ${cy + 9} Z" fill="#FB8C00" stroke="#E65100" stroke-width="2"/>`;
}

/** Três painéis lado a lado com título, cena desenhada e 4 linhas de texto. */
function svgTresPaineis(titulo: string, paineis: { titulo: string; cor: string; cena: (cx: number) => string; linhas: string[] }[], rodape: string): string {
  let s = abrir() + SETA;
  s += texto(250, 26, titulo, 14, "#0F3D2E", "bold");
  paineis.forEach((p, i) => { const cx = [83, 250, 417][i]; s += painelRegra(cx, p.titulo, p.cor, p.cena(cx), p.linhas); });
  s += texto(250, 294, rodape, 10, "#6B7280");
  return s + `</svg>`;
}

/** Fundamentos (as 3 estações): arremessar, segurar e bloquear. */
function svgFundamentos(): string {
  return svgTresPaineis("DODGE BALL — OS 3 FUNDAMENTOS (ESTAÇÕES)", [
    { titulo: "ARREMESSAR", cor: "#C62828", linhas: ["Alvo baixo a 4 m", "mão aberta atrás da bola,", "cotovelo alto e", "acompanha com o olhar"],
      cena: (cx) => jogador(cx - 48, 130, AZUL) + bola(cx - 28, 122, AZUL) + seta(cx - 18, 124, cx + 28, 132) + cone(cx + 46, 132)
        + `<line x1="${cx - 48}" y1="152" x2="${cx + 46}" y2="152" stroke="#9CA3AF" stroke-width="1.5"/>` + texto(cx, 166, "4 m", 10, "#6B7280", "bold") },
    { titulo: "SEGURAR", cor: "#2E7D32", linhas: ["Recepção com as duas mãos", "abraça a bola contra", "o corpo; depois aumenta", "a distância (3 m → 5 m)"],
      cena: (cx) => jogador(cx - 46, 130, AZUL) + bola(cx - 26, 130, AZUL) + seta(cx - 16, 130, cx + 26, 130) + jogador(cx + 50, 130, AZUL) + bola(cx + 36, 130, "#FFFFFF")
        + `<path d="M ${cx + 36} 108 L ${cx + 44} 116 L ${cx + 58} 100" stroke="#2E7D32" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`
        + `<line x1="${cx - 46}" y1="152" x2="${cx + 46}" y2="152" stroke="#9CA3AF" stroke-width="1.5"/>` + texto(cx, 166, "3 m", 10, "#6B7280", "bold") },
    { titulo: "BLOQUEAR", cor: "#1565C0", linhas: ["Bola firme na frente", "do tronco, sem soltar", "segurou = não está", "queimado"],
      cena: (cx) => jogador(cx - 46, 130, VERMELHO) + bola(cx - 26, 130, VERMELHO) + seta(cx - 16, 130, cx + 12, 130) + bola(cx + 24, 130, AZUL) + jogador(cx + 44, 130, AZUL)
        + `<path d="M ${cx + 14} 108 L ${cx + 22} 116 L ${cx + 36} 100" stroke="#2E7D32" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` },
  ], "Rodízio a cada 7 min · bola macia · alvo sempre abaixo da cintura");
}

/** Estratégia: ataque simultâneo, proteção e recuo estratégico. */
function svgEstrategia(): string {
  return svgTresPaineis("DODGE BALL — ESTRATÉGIAS DE EQUIPE", [
    { titulo: "ATAQUE JUNTO", cor: "#C62828", linhas: ["Ataque simultâneo", "2 ou mais arremessam", "no mesmo alvo", "(1-2-3, ARREMESSA!)"],
      cena: (cx) => jogador(cx - 44, 108, VERMELHO) + bola(cx - 26, 108, VERMELHO) + jogador(cx - 44, 152, VERMELHO) + bola(cx - 26, 152, VERMELHO)
        + seta(cx - 16, 112, cx + 28, 126) + seta(cx - 16, 148, cx + 28, 134) + jogador(cx + 44, 130, AZUL) },
    { titulo: "PROTEÇÃO", cor: "#2E7D32", linhas: ["Quem tem bola fica", "na frente do colega", "sem bola, pronto", "para bloquear"],
      cena: (cx) => jogador(cx - 46, 130, VERMELHO) + bola(cx - 26, 130, VERMELHO) + seta(cx - 16, 130, cx + 4, 130)
        + jogador(cx + 18, 130, AZUL) + bola(cx + 18, 130, "#FFFFFF") + jogador(cx + 46, 130, "#64B5F6") },
    { titulo: "RECUO", cor: "#1565C0", linhas: ["Adversário com muitas", "bolas: recue para a", "linha de fundo e", "ganhe tempo de reação"],
      cena: (cx) => `<line x1="${cx + 58}" y1="100" x2="${cx + 58}" y2="160" stroke="#9CA3AF" stroke-width="3"/>` + texto(cx + 58, 174, "fundo", 9, "#6B7280")
        + jogador(cx - 4, 120, "#90CAF9") + jogador(cx - 4, 140, "#90CAF9") + seta(cx + 8, 120, cx + 48, 120) + seta(cx + 8, 140, cx + 48, 140)
        + jogador(cx + 40, 120, AZUL) + jogador(cx + 40, 140, AZUL) },
  ], "Comunicar em voz alta: quem pega qual bola · quem ataca · quem protege");
}

/** Festival: quadra com árbitros-alunos e o que eles observam. */
function svgFestival(): string {
  let s = abrir();
  s += texto(250, 26, "DODGE BALL — FESTIVAL COM ÁRBITROS-ALUNOS", 14, "#0F3D2E", "bold");
  const x0 = 24, x1 = 324, y0 = 66, y1 = 208, cx = 174, my = (y0 + y1) / 2;
  s += `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="#EDBE68" stroke="#FFFFFF" stroke-width="3"/>`;
  s += `<line x1="${cx}" y1="${y0}" x2="${cx}" y2="${y1}" stroke="#FFFFFF" stroke-width="3"/>`;
  for (const x of [cx - 50, cx + 50]) s += `<line x1="${x}" y1="${y0}" x2="${x}" y2="${y1}" stroke="#E53935" stroke-width="2" stroke-dasharray="7 5"/>`;
  for (const d of [-45, -15, 15, 45]) { s += jogador(x0 + 12, my + d, AZUL) + jogador(x1 - 12, my + d, VERMELHO); }
  for (const d of [-30, 0, 30]) s += bola(cx, my + d, "#FFFFFF");
  // árbitros-alunos (quadrados amarelos com apito) nas laterais
  for (const [x, y] of [[cx - 70, y0 - 14], [cx + 70, y1 + 14]]) {
    s += `<rect x="${x - 9}" y="${y - 9}" width="18" height="18" rx="3" fill="#FDD835" stroke="#F57F17" stroke-width="2"/>` + texto(x, y + 4, "A", 11, "#5D4037", "bold");
  }
  s += texto(cx - 56, y0 - 10, "árbitro-aluno", 9.5, "#5D4037", "bold", "start");
  s += texto(cx + 84, y1 + 18, "árbitro-aluno", 9.5, "#5D4037", "bold", "start");
  // lista do que o árbitro observa
  s += `<rect x="346" y="66" width="136" height="142" rx="8" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5"/>`;
  s += `<rect x="346" y="66" width="136" height="26" rx="8" fill="#6A1B9A"/>` + texto(414, 84, "O ÁRBITRO OBSERVA", 11.5, "#FFFFFF", "bold");
  ["linha de ativação", "queimados", "salvamentos", "bloqueios", "arremesso na cabeça"].forEach((t, i) => { s += texto(358, 112 + i * 19, "• " + t, 11, "#1F2937", "normal", "start"); });
  // faixa de formato e autoavaliação
  s += `<rect x="24" y="248" width="458" height="36" rx="8" fill="#E8F5E9" stroke="#A5D6A7" stroke-width="1.5"/>`;
  s += texto(253, 264, "2 partidas de 6 min por time · decisões em voz alta · sem ranking de campeões", 11, "#1B5E20", "bold");
  s += texto(253, 278, "Autoavaliação: participação · respeito ao árbitro · fundamentos · contribuição para o time", 10.5, "#2E7D32");
  return s + `</svg>`;
}

export function svgDiagramaDodgeBall(chave: ChaveDiagramaDodgeBall): string {
  switch (chave) {
    case "quadra": return svgQuadra();
    case "regras": return svgRegras();
    case "fundamentos": return svgFundamentos();
    case "estrategia": return svgEstrategia();
    case "festival": return svgFestival();
  }
}

/** Converte o SVG em PNG (base64) no navegador, para entrar no Word e na prévia. */
export async function diagramaDodgeBallPng(chave: ChaveDiagramaDodgeBall): Promise<{ url: string; base64: string; contentType: string } | null> {
  try {
    const svg = svgDiagramaDodgeBall(chave);
    const img = new Image();
    await new Promise<void>((ok, erro) => {
      img.onload = () => ok();
      img.onerror = () => erro(new Error("svg"));
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    });
    const canvas = document.createElement("canvas");
    canvas.width = 1000; canvas.height = 600;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#FFFFFF"; ctx.fillRect(0, 0, 1000, 600);
    ctx.drawImage(img, 0, 0, 1000, 600);
    const url = canvas.toDataURL("image/png");
    return { url, base64: url.split(",")[1], contentType: "image/png" };
  } catch {
    return null;
  }
}
