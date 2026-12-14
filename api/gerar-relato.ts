// Transcreve e estrutura um relato falado pelo professor (Gemini multimodal).
// Entrada (JSON): { audio?: base64, mimeType?: string, texto?: string,
//                   contextoTurma?: { turma?: string, alunos?: string[] } }
// Só responde a professor logado (valida o token no Supabase) e a chave
// GEMINI_API_KEY fica só aqui, no servidor.
import { GoogleGenAI } from '@google/genai';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://rsifjxeqitgiecqwvien.supabase.co';
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_Vw7h5WZ5BF-GzaAM0hOECg_TMjwdiby';

const MODELO = process.env.GEMINI_RELATO_MODEL || 'gemini-3.5-flash-lite';
const TIPOS = [
  'Pedagógico / Rendimento',
  'Comportamental / Disciplinar',
  'Atendimento / Conversa',
  'Destaque Positivo',
  'Infraestrutura / Material',
];
const MIMES_OK = ['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg', 'audio/wav', 'audio/aac'];
const LIMITE_BASE64 = 4_000_000; // funções da Vercel aceitam ~4,5MB de corpo

const INSTRUCAO = `Você é um assistente pedagógico escolar. Ouça o áudio gravado por um professor logo após a aula (ou leia o texto ditado por ele) e transforme-o em um registro escolar formal, objetivo, imparcial e claro em Português do Brasil.
Corrija vícios de linguagem oral sem inventar fatos que não foram ditos. Se uma lista de alunos da turma for fornecida no contexto, utilize-a para grafar corretamente os nomes próprios mencionados.
Retorne estritamente um objeto JSON com as chaves:
- "tipo": uma das opções exatas: ${TIPOS.map(t => `"${t}"`).join(', ')}.
- "resumo": título objetivo de no máximo 10 palavras.
- "relato_formal": descrição detalhada e impessoal do ocorrido em terceira pessoa ou primeira pessoa formal.
- "encaminhamento": providência tomada pelo professor ou sugestão de acompanhamento (se não mencionado, indicar "Registro para acompanhamento docente.").
- "transcricao_bruta": transcrição fiel do que foi falado no áudio (se a entrada for texto, repita o texto).
- "nomes_identificados": array de strings com os nomes de alunos citados.`;

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido.' });

  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'Sessão expirada. Entre de novo no app.' });
  try {
    const sessao = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
    });
    if (!sessao.ok) return res.status(401).json({ error: 'Sessão inválida. Entre de novo no app.' });
  } catch {
    return res.status(502).json({ error: 'Não consegui validar o login. Tente de novo.' });
  }

  const chave = process.env.GEMINI_API_KEY;
  if (!chave) return res.status(500).json({ error: 'A chave GEMINI_API_KEY ainda não foi configurada no Vercel.', codigo: 'sem_chave' });

  const body = req.body || {};
  const audio = typeof body.audio === 'string' ? body.audio : '';
  const texto = typeof body.texto === 'string' ? body.texto.trim() : '';
  const mimeType = String(body.mimeType || '').split(';')[0].trim().toLowerCase();
  if (!audio && !texto) return res.status(400).json({ error: 'Envie um áudio ou um texto.' });
  if (audio) {
    if (!MIMES_OK.includes(mimeType)) return res.status(400).json({ error: `Formato de áudio não suportado (${mimeType || 'vazio'}).` });
    if (audio.length > LIMITE_BASE64) return res.status(413).json({ error: 'Áudio grande demais. Grave até 2 minutos.' });
  }
  if (texto.length > 8000) return res.status(400).json({ error: 'Texto longo demais.' });

  const ctx = body.contextoTurma || {};
  const alunos: string[] = Array.isArray(ctx.alunos) ? ctx.alunos.filter((a: any) => typeof a === 'string').slice(0, 80) : [];
  const contexto = [
    ctx.turma ? `Turma: ${String(ctx.turma).slice(0, 40)}` : '',
    alunos.length ? `Alunos da turma (use para grafar nomes): ${alunos.join('; ')}` : '',
  ].filter(Boolean).join('\n');

  try {
    const ai = new GoogleGenAI({ apiKey: chave });
    const partes: any[] = [];
    if (contexto) partes.push({ text: `Contexto:\n${contexto}` });
    if (audio) partes.push({ inlineData: { mimeType, data: audio } });
    else partes.push({ text: `Texto do professor:\n${texto}` });

    const resp = await ai.models.generateContent({
      model: MODELO,
      contents: [{ role: 'user', parts: partes }],
      config: { systemInstruction: INSTRUCAO, responseMimeType: 'application/json', temperature: 0.2 },
    });

    let dados: any;
    try {
      dados = JSON.parse(String(resp.text || '').replace(/^```(?:json)?|```$/g, '').trim());
    } catch {
      return res.status(502).json({ error: 'A IA devolveu uma resposta inválida. Tente gravar de novo.' });
    }
    return res.status(200).json({
      tipo: TIPOS.includes(dados.tipo) ? dados.tipo : TIPOS[2],
      resumo: String(dados.resumo || '').slice(0, 200),
      relato_formal: String(dados.relato_formal || ''),
      encaminhamento: String(dados.encaminhamento || 'Registro para acompanhamento docente.'),
      transcricao_bruta: String(dados.transcricao_bruta || texto),
      nomes_identificados: Array.isArray(dados.nomes_identificados) ? dados.nomes_identificados.map(String) : [],
    });
  } catch (e) {
    console.error('gerar-relato error:', e);
    return res.status(500).json({ error: 'Falha ao processar o relato: ' + String((e as any)?.message || e) });
  }
}
