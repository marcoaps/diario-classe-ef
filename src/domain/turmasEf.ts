// Turmas da escola: 6º ao 9º ano, letras A–F (24 turmas). Esta é a ÚNICA lista de
// turmas do app — as telas importam daqui em vez de escrever a lista à mão.
// Contraturno: A, B, C estudam de manhã (prática de EF à tarde);
// D, E, F estudam à tarde (prática de EF pela manhã).
export const SERIES_EF = ['6', '7', '8', '9'] as const;
export const LETRAS_EF = ['A', 'B', 'C', 'D', 'E', 'F'] as const;

export const TURMAS_EF: string[] = SERIES_EF.flatMap(s => LETRAS_EF.map(l => `${s}${l}`));

/** Turmas de uma série ("7" → 7A…7F). */
export function turmasDaSerie(serie: string): string[] {
  return LETRAS_EF.map(l => `${serie}${l}`);
}

/** Turmas de várias séries juntas (["6","7"] → 6A…6F, 7A…7F). */
export function turmasDasSeries(series: readonly string[]): string[] {
  return series.flatMap(turmasDaSerie);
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
