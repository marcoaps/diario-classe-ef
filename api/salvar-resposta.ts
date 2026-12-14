// Salva as respostas lidas de uma folha impressa (public/upload-folha.html).
// Só professor logado: o token do professor é validado no Supabase e a gravação
// roda COM esse token, então a regra do banco (RLS) também vale. Sem login, o
// banco recusa — antes, qualquer pessoa podia sobrescrever respostas de alunos.
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://rsifjxeqitgiecqwvien.supabase.co';
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_Vw7h5WZ5BF-GzaAM0hOECg_TMjwdiby';

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'Entre no Diário (no mesmo navegador) e tente de novo.' });
  try {
    const sessao = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
    });
    if (!sessao.ok) return res.status(401).json({ error: 'Login vencido. Abra o Diário no mesmo navegador e tente de novo.' });
  } catch {
    return res.status(502).json({ error: 'Não consegui validar o login. Tente de novo.' });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
  });

  const { avaliacao_id, aluno_id, respostas, metodo_scan } = req.body || {};
  if (!avaliacao_id || !aluno_id || !respostas) {
    return res.status(400).json({ error: 'Dados incompletos' });
  }

  const { error } = await supabase
    .from('avaliacoes_respostas')
    .upsert({
      avaliacao_id,
      aluno_id,
      respostas,
      metodo_scan: metodo_scan || 'upload'
    }, { onConflict: 'avaliacao_id,aluno_id' });

  if (error) return res.status(500).json({ error: error.message });

  return res.status(200).json({ ok: true });
}
