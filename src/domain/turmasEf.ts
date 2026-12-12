// Turmas do professor em 2027 (horário de Educação Física de 2027, esboço de 12/12/2026):
// terça 6F, 7D, 7E, 7F (manhã) e 7A, 7B (tarde); quarta 8D–8F e 8A–8C; quinta 9D–9F e 9A–9C.
// A 7C ficou com outro professor (era a 6C de 2026); os demais 6º anos também. Esta é a
// ÚNICA lista de turmas do app — as telas importam daqui em vez de escrever à mão.
// Contraturno: A, B, C estudam de manhã (prática de EF à tarde);
// D, E, F estudam à tarde (prática de EF pela manhã).
export const SERIES_EF = ['6', '7', '8', '9'] as const;

/** Turmas do professor em cada dia da semana (0=domingo … 6=sábado). */
export const TURMAS_POR_DIA: Record<number, string[]> = {
  2: ['6F', '7A', '7B', '7D', '7E', '7F'],
  3: ['8A', '8B', '8C', '8D', '8E', '8F'],
  4: ['9A', '9B', '9C', '9D', '9E', '9F'],
};

export const TURMAS_EF: string[] = Object.values(TURMAS_POR_DIA).flat();

/** Turmas de uma série do professor ("7" → 7A, 7B, 7D, 7E, 7F). */
export function turmasDaSerie(serie: string): string[] {
  return TURMAS_EF.filter(t => t[0] === serie);
}

/** Turmas de várias séries juntas (["6","7"] → 6F, 7A, 7B…). */
export function turmasDasSeries(series: readonly string[]): string[] {
  return series.flatMap(turmasDaSerie);
}

/** Turmas do dia separadas pelo turno da PRÁTICA de EF (D–F de manhã, A–C à tarde). */
export function turmasDoDiaPorTurno(dia: number): { manha: string[]; tarde: string[] } {
  const turmas = TURMAS_POR_DIA[dia] ?? [];
  return {
    manha: turmas.filter(t => turnoDaTurma(t).pratica === 'Manhã'),
    tarde: turmas.filter(t => turnoDaTurma(t).pratica === 'Tarde'),
  };
}

/** Turno em que a turma estuda e turno da prática de EF (contraturno). */
export function turnoDaTurma(codigo: string): { estuda: 'Manhã' | 'Tarde'; pratica: 'Manhã' | 'Tarde' } {
  const letra = codigo.trim().toUpperCase().slice(-1);
  return 'ABC'.includes(letra)
    ? { estuda: 'Manhã', pratica: 'Tarde' }
    : { estuda: 'Tarde', pratica: 'Manhã' };
}

// Atalhos por série ("Todos 8º" etc) nas telas que montam times/escalações.
export const GRUPOS_SERIE_EF: [string, string[]][] = SERIES_EF.map(s => [`${s}º`, turmasDaSerie(s)]);

/** "9ºD", "9º Ano D", "9D" → "9D" (mesmo formato de TURMAS_EF). */
export function codigoTurma(nome: string): string {
  const t = nome.trim();
  if (/^\d+[A-Z]$/i.test(t)) return t.toUpperCase();
  const m = t.match(/(\d+).*?([A-Z])$/i);
  if (m) return `${m[1]}${m[2].toUpperCase()}`;
  return t.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
}

/** A turma tem aula de Educação Física com o professor? */
export function ehTurmaEf(nome: string): boolean {
  return TURMAS_EF.includes(codigoTurma(nome));
}

/**
 * Deixa só as turmas de EF do professor (TURMAS_EF). Com `verTodas`, devolve
 * todas as turmas cadastradas. A turma em `manterNome` (a que está selecionada) nunca some
 * da lista, mesmo não sendo de EF, para o botão ativo continuar visível.
 */
export function filtrarTurmasEf<T extends { name: string }>(turmas: T[], verTodas: boolean, manterNome?: string | null): T[] {
  if (verTodas) return turmas;
  return turmas.filter(t => ehTurmaEf(t.name) || (!!manterNome && t.name === manterNome));
}
