// Artilharia e disciplina (cartões) do campeonato inteiro, a partir das súmulas
// virtuais já encerradas de cada jogo. Lógica pura (sem React/Supabase), para
// poder ser testada à parte — mesmo padrão de sumulaFutsal.ts.
//
// Só existe súmula virtual no Futsal por enquanto (ver Confrontos.tsx), então
// esta tela só aparece nessa modalidade.
import type { Sumula } from './sumulaFutsal';
import type { Jogo } from './interclassesCampeonato';

export interface ArtilheiroRanking {
  nome: string;
  equipe: string;
  gols: number;
}

export interface DisciplinaRanking {
  nome: string;
  equipe: string;
  amarelos: number;
  vermelhos: number;
  // Aviso visual, não bloqueio automático: o professor decide se aplica a
  // suspensão na próxima súmula. Sem um "cumprir suspensão" no banco, reavaliar
  // o limite abaixo se a regra oficial do Interclasse mudar.
  suspensoSugerido: boolean;
}

export const AMARELOS_PARA_SUSPENSAO_SUGERIDA = 3;

interface JogoComSumula { jogo: Jogo; sumula: Sumula | null; }

function nomeDoLado(jogo: Jogo, lado: 'A' | 'B'): string {
  return (lado === 'A' ? jogo.equipeA : jogo.equipeB) ?? '—';
}

export function calcularArtilharia(jogosComSumula: JogoComSumula[]): ArtilheiroRanking[] {
  const porJogador = new Map<string, ArtilheiroRanking>();
  for (const { jogo, sumula } of jogosComSumula) {
    if (!sumula) continue;
    for (const e of sumula.eventos) {
      if (e.tipo !== 'gol' || !e.nome) continue; // gol contra não conta pro artilheiro, e sem nome não dá para ranquear
      const equipe = nomeDoLado(jogo, e.lado);
      const chave = `${equipe}|${e.nome}`;
      const atual = porJogador.get(chave) ?? { nome: e.nome, equipe, gols: 0 };
      atual.gols += 1;
      porJogador.set(chave, atual);
    }
  }
  return Array.from(porJogador.values()).sort((a, b) => b.gols - a.gols || a.nome.localeCompare(b.nome, 'pt-BR'));
}

export function calcularDisciplina(jogosComSumula: JogoComSumula[]): DisciplinaRanking[] {
  const porJogador = new Map<string, DisciplinaRanking>();
  for (const { jogo, sumula } of jogosComSumula) {
    if (!sumula) continue;
    for (const e of sumula.eventos) {
      if ((e.tipo !== 'amarelo' && e.tipo !== 'vermelho') || !e.nome) continue;
      const equipe = nomeDoLado(jogo, e.lado);
      const chave = `${equipe}|${e.nome}`;
      const atual = porJogador.get(chave) ?? { nome: e.nome, equipe, amarelos: 0, vermelhos: 0, suspensoSugerido: false };
      if (e.tipo === 'amarelo') atual.amarelos += 1; else atual.vermelhos += 1;
      porJogador.set(chave, atual);
    }
  }
  const lista = Array.from(porJogador.values());
  lista.forEach(j => { j.suspensoSugerido = j.amarelos >= AMARELOS_PARA_SUSPENSAO_SUGERIDA || j.vermelhos > 0; });
  return lista.sort((a, b) => (b.vermelhos - a.vermelhos) || (b.amarelos - a.amarelos) || a.nome.localeCompare(b.nome, 'pt-BR'));
}
