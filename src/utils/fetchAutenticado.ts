import { supabase } from '../data/supabase';

/** fetch que leva o login do professor (necessário em /api/claude e similares). */
export async function fetchAutenticado(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const { data } = await supabase.auth.getSession();
  const headers = new Headers(init.headers);
  if (data.session?.access_token) headers.set('Authorization', `Bearer ${data.session.access_token}`);
  return fetch(input, { ...init, headers });
}
