// Diagramas do Dodge Ball desenhados por código (SVG), com as regras do vídeo do
// professor: quadra de vôlei 18 x 9 m, linha de ativação a 3 m da linha central,
// 6 bolas na linha central. Não dependem de foto: saem sempre certos e iguais.
// Proporção 5:3 (a mesma do espaço da imagem no Word da Sequência Didática).

export type ChaveDiagramaDodgeBall = "quadra" | "regras";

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

export function svgDiagramaDodgeBall(chave: ChaveDiagramaDodgeBall): string {
  return chave === "quadra" ? svgQuadra() : svgRegras();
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
