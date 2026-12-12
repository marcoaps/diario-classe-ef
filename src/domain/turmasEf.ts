// Turmas do professor em 2027: 7º ao 9º ano, letras A–F, menos a 7C (17 turmas) — as que já
// estão na escola. Os 6º anos novos ficam com outro professor; eles existem no
// app só pelo botão "ver todas as turmas" (a escola tem 24). Esta é a ÚNICA
// lista de turmas do app — as telas importam daqui em vez de escrever à mão.
// Contraturno: A, B, C estudam de manhã (prática de EF à tarde);
// D, E, F estudam à tarde (prática de EF pela manhã).
export const SERIES_EF = ['7', '8', '9'] as const;
export const LETRAS_EF = ['A', 'B', 'C', 'D', 'E', 'F'] as const;

// Turmas que existem na escola mas passaram para outro professor em 2027.
// Saem de todas as listas do app (continuam no cadastro e no "ver todas as turmas").
// 7C: era o 6C de 2026 (turma da outra professora).
export const TURMAS_DE_OUTRO_PROFESSOR: readonly string[] = ['7C'];

export const TURMAS_EF: string[] = SERIES_EF
  .flatMap(s => LETRAS_EF.map(l => `${s}${l}`))
  .filter(t => !TURMAS_DE_OUTRO_PROFESSOR.includes(t));

/** Turmas de uma série ("7" → 7A, 7B, 7D…; sem as de outro professor). */
export function turmasDaSerie(serie: string): string[] {
  return LETRAS_EF.map(l => `${serie}${l}`).filter(t => !TURMAS_DE_OUTRO_PROFESSOR.includes(t));
}

/** Turmas de várias séries juntas (["6","7"] → 6A…6F, 7A…7F). */
export function turmasDasSeries(series: readonly string[]): string[] {
  return series.flatMap(turmasDaSerie);
}

/**
 * Série(s) que o professor atende em cada dia da semana (0=domingo … 6=sábado).
 * PROVISÓRIO: igual ao padrão de 2026 (segunda 7º, quarta 8º, quinta 9º).
 * Quando o horário de 2027 sair, é só ajustar aqui — as duas agendas usam isto.
 */
export const SERIES_POR_DIA: Record<number, string[]> = { 1: ['7'], 3: ['8'], 4: ['9'] };

/** Turmas do dia separadas pelo turno da PRÁTICA de EF (D–F de manhã, A–C à tarde). */
export function turmasDoDiaPorTurno(dia: number): { manha: string[]; tarde: string[] } {
  const turmas = (SERIES_POR_DIA[dia] ?? []).flatMap(turmasDaSerie);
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
