// ============================================================================
// Preparação da FOTO da folha de respostas (upload de galeria/câmera do
// celular) antes do motor OMR:
//   1. Carrega a imagem num canvas, limitando o tamanho (foto de 12 MP deixa
//      tudo lento e não melhora a leitura).
//   2. Procura o QR em mais de um tamanho (o jsQR falha às vezes na foto
//      enorme e às vezes na pequena).
//   3. Usa os cantos do próprio QR para descobrir se a foto está de lado ou
//      de cabeça para baixo e gira para a posição certa — o QR é impresso na
//      mesma orientação da folha.
// ============================================================================

import jsQR from 'jsqr';

/** Lado maior do canvas de trabalho. A leitura das bolhas usa uma cópia de 1000 px; 2400 sobra. */
const LADO_MAX_FOTO = 2400;
/** Tamanhos (lado maior) em que o QR é procurado, na ordem. 0 = tamanho do canvas de trabalho. */
const TAMANHOS_BUSCA_QR = [1200, 1800, 0, 800];

export interface QrNaFoto {
  conteudo: string;
  /** Quantos graus (múltiplo de 90, sentido horário) a foto precisa girar para a folha ficar em pé. */
  giroParaEndireitar: 0 | 90 | 180 | 270;
}

export function carregarFotoEmCanvas(file: File | Blob): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      // O navegador já aplica a orientação EXIF ao desenhar a imagem.
      const maior = Math.max(img.width, img.height);
      const escala = maior > LADO_MAX_FOTO ? LADO_MAX_FOTO / maior : 1;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * escala);
      canvas.height = Math.round(img.height * escala);
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Não foi possível abrir esta imagem.')); };
    img.src = url;
  });
}

function copiaNoTamanho(origem: HTMLCanvasElement, ladoMax: number): { canvas: HTMLCanvasElement; escala: number } {
  const maior = Math.max(origem.width, origem.height);
  if (!ladoMax || maior <= ladoMax) return { canvas: origem, escala: 1 };
  const escala = ladoMax / maior;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(origem.width * escala);
  canvas.height = Math.round(origem.height * escala);
  canvas.getContext('2d')!.drawImage(origem, 0, 0, canvas.width, canvas.height);
  return { canvas, escala };
}

/** Procura o QR em alguns tamanhos e calcula a orientação da folha pelos cantos dele. */
export function lerQrDaFoto(canvas: HTMLCanvasElement): QrNaFoto | null {
  const testados = new Set<number>();
  for (const lado of TAMANHOS_BUSCA_QR) {
    const { canvas: c } = copiaNoTamanho(canvas, lado);
    if (testados.has(c.width)) continue;
    testados.add(c.width);
    const dados = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
    const code = jsQR(dados.data, dados.width, dados.height, { inversionAttempts: 'dontInvert' });
    if (!code) continue;
    // Vetor do canto superior-esquerdo ao superior-direito do QR = "para a
    // direita" da folha. Ângulo 0 = folha em pé; 90 = folha girada 90° no
    // sentido horário na foto, etc.
    const { topLeftCorner: a, topRightCorner: b } = code.location;
    const angulo = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI; // -180..180
    const quadrante = ((Math.round(angulo / 90) % 4) + 4) % 4; // 0..3
    const giro = ((4 - quadrante) % 4) * 90 as 0 | 90 | 180 | 270;
    return { conteudo: code.data, giroParaEndireitar: giro };
  }
  return null;
}

/** Gira o canvas em múltiplos de 90° (sentido horário). */
export function girarCanvas(origem: HTMLCanvasElement, graus: 0 | 90 | 180 | 270): HTMLCanvasElement {
  if (graus === 0) return origem;
  const canvas = document.createElement('canvas');
  const deLado = graus === 90 || graus === 270;
  canvas.width = deLado ? origem.height : origem.width;
  canvas.height = deLado ? origem.width : origem.height;
  const ctx = canvas.getContext('2d')!;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((graus * Math.PI) / 180);
  ctx.drawImage(origem, -origem.width / 2, -origem.height / 2);
  return canvas;
}
