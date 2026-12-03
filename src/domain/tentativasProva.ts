// Limite de tentativas da prova online. O professor pode liberar tentativas
// extras para um aluno (tabela prova_tentativas_extras).

/** Bimestre lido do título ("...4ºBimestre..."), igual a api/sincronizar-nota-online.ts. */
export function bimestreDoTitulo(titulo: string): number | null {
  const m = titulo.match(/([1-4])\s*[º°o]?\s*bim/i);
  return m ? parseInt(m[1], 10) : null;
}

/** 4º Bimestre (2026): 2 tentativas. Demais provas: 3. */
export const limiteBaseTentativas = (bimestre: number | null) => (bimestre === 4 ? 2 : 3);

/** Tabela ainda não criada no banco (migração não rodada). */
export const tabelaInexistente = (e: { code?: string } | null) => e?.code === 'PGRST205' || e?.code === '42P01';
