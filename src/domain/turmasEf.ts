// Turmas reais que têm aula de Educação Física com o professor, e os
// agrupamentos por série usados como atalho ("Todos 8º" etc) nas telas que
// montam times/escalações — não é "toda turma daquele ano", é a combinação
// real que joga junto (ex: 7º só D/E/F, sem B/C; 9º só D/E/F, sem A/B/C).
export const TURMAS_EF = ["6F", "7B", "7C", "7D", "7E", "7F", "8A", "8B", "8C", "8D", "8E", "8F", "9A", "9B", "9C", "9D", "9E", "9F"];

export const GRUPOS_SERIE_EF: [string, string[]][] = [
  ['6º', ['6F']],
  ['7º', ['7D', '7E', '7F']],
  ['8º', ['8A', '8B', '8C', '8D', '8E', '8F']],
  ['9º', ['9D', '9E', '9F']],
];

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
 * Deixa só as 18 turmas de EF do professor. Com `verTodas`, devolve todas as
 * 24 da escola. A turma em `manterNome` (a que está selecionada) nunca some
 * da lista, mesmo não sendo de EF, para o botão ativo continuar visível.
 */
export function filtrarTurmasEf<T extends { name: string }>(turmas: T[], verTodas: boolean, manterNome?: string | null): T[] {
  if (verTodas) return turmas;
  return turmas.filter(t => ehTurmaEf(t.name) || (!!manterNome && t.name === manterNome));
}
