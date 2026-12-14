// Repasse para a API da Anthropic, usado pelas telas do PROFESSOR (IA, correção,
// gerador de questões). Exige o login do professor: antes qualquer pessoa que
// descobrisse este endereço gastava a chave da escola. A correção da resposta do
// aluno usa outra rota, com limites (api/corrigir-dissertativa.ts).
const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://rsifjxeqitgiecqwvien.supabase.co';
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_Vw7h5WZ5BF-GzaAM0hOECg_TMjwdiby';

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

    try {
        const response = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': process.env.ANTHROPIC_API_KEY || '',
                'anthropic-version': '2023-06-01',
                'anthropic-beta': 'pdfs-2024-09-25'
            },
            body: JSON.stringify(req.body)
        });

        const data = await response.json();

        if (!response.ok) {
            console.error('Anthropic API error:', response.status, data);
        }

        return res.status(response.status).json(data);

    } catch (e) {
        console.error('Proxy error:', e);
        return res.status(500).json({ error: String(e) });
    }
}
