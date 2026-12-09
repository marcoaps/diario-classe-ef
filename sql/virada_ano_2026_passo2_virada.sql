-- VIRADA DE ANO 2026 → 2027 — PASSO 2: VIRADA DE TURMAS E LIMPEZA DO ANO
-- Rode no SQL Editor do Supabase, DEPOIS do passo 1 (backup).
--
-- O que faz (tudo ou nada: se qualquer comando falhar, NADA é alterado):
--   0. TRAVA: aborta se alguma tabela não tiver a cópia _bkp2026 com o mesmo nº de linhas.
--   1. Zera os dados do ano (notas, frequência, respostas de provas, interclasses, rodízio...).
--   2. Remove os alunos dos 9º anos (ficam guardados em alunos_bkp2026 e notas_bkp2026).
--   3. Promove: 8º -> 9º, 7º -> 8º, 6º -> 7º, mantendo a letra (6A->7A ... 8F->9F).
--      Letras A,B,C = manhã (prática à tarde); D,E,F = tarde (prática pela manhã).
--
-- NÃO mexe em: banco_questoes, questoes, exercicios_fixacao, charges_didaticas,
--   personagens_charges, interclasses_configuracoes, avaliacoes, provas, trabalhos, alunos_especiais.
-- Os 6º anos novos entram no PASSO 3 (com a lista do Simaed).

-- ── ANTES: quantos alunos por turma (guarde este resultado) ──────────────────
select turma_id, count(*) as alunos from alunos group by turma_id order by turma_id;

begin;

-- ── 0. TRAVA DE SEGURANÇA ────────────────────────────────────────────────────
do $$
declare
  t text; n_orig bigint; n_copia bigint;
  conferir text[] := array[
    'alunos','notas','frequencia','trabalhos_registros','conteudo_aulas',
    'avaliacoes_respostas','avaliacoes_respostas_ajustes','folhas_respostas','respostas',
    'prova_alunos_autorizados','prova_tentativas_extras','prova_faltas_justificadas','prova_envios_iniciados',
    'aluno_codigos_prova',
    'interclasses_sumulas','interclasses_jogos','interclasses_inscricoes','interclasses_elegibilidade',
    'interclasses_times_codigos','interclasses_campeonatos',
    'rodizio_sumulas','rodizio_jogos','rodizio_times_jogadores','rodizio_times','rodizio_sessoes',
    'torneio_jogadores','torneio_times','futsal_escalacoes'
  ];
begin
  foreach t in array conferir loop
    if to_regclass('public.' || t) is not null then
      if to_regclass('public.' || t || '_bkp2026') is null then
        raise exception 'ABORTADO: falta a cópia %_bkp2026. Rode o passo 1 de novo.', t;
      end if;
      execute format('select count(*) from public.%I', t) into n_orig;
      execute format('select count(*) from public.%I', t || '_bkp2026') into n_copia;
      if n_orig <> n_copia then
        raise exception 'ABORTADO: % tem % linhas e a cópia tem %. Dados mudaram depois do backup; rode o passo 1 apagando a cópia antiga.', t, n_orig, n_copia;
      end if;
    end if;
  end loop;
end $$;

-- ── 1. ZERAR OS DADOS DO ANO (filhos antes dos pais) ─────────────────────────
do $$
declare
  t text;
  limpar text[] := array[
    'avaliacoes_respostas_ajustes','avaliacoes_respostas','folhas_respostas','respostas',
    'prova_alunos_autorizados','prova_tentativas_extras','prova_faltas_justificadas','prova_envios_iniciados',
    'aluno_codigos_prova',
    'trabalhos_registros','frequencia','conteudo_aulas','notas',
    'interclasses_sumulas','interclasses_jogos','interclasses_inscricoes','interclasses_elegibilidade',
    'interclasses_times_codigos','interclasses_campeonatos',
    'rodizio_sumulas','rodizio_jogos','rodizio_times_jogadores','rodizio_times','rodizio_sessoes',
    'torneio_jogadores','torneio_times','futsal_escalacoes'
  ];
begin
  foreach t in array limpar loop
    if to_regclass('public.' || t) is not null then
      execute format('delete from public.%I', t);
      raise notice 'ZERADA: %', t;
    end if;
  end loop;
end $$;

-- ── 2. SAEM OS 9º ANOS ───────────────────────────────────────────────────────
delete from alunos where turma_id in ('9A','9B','9C','9D','9E','9F');

-- ── 3. PROMOÇÃO (uma etapa por vez, de cima para baixo, para não colidir nº de chamada)
update alunos set turma_id = '9' || right(turma_id, 1) where turma_id in ('8A','8B','8C','8D','8E','8F');
update alunos set turma_id = '8' || right(turma_id, 1) where turma_id in ('7A','7B','7C','7D','7E','7F');
update alunos set turma_id = '7' || right(turma_id, 1) where turma_id in ('6A','6B','6C','6D','6E','6F');

-- ── DEPOIS: conferência ──────────────────────────────────────────────────────
-- Esperado: só 7A-7F, 8A-8F e 9A-9F; nenhuma turma 6.
select turma_id, count(*) as alunos from alunos group by turma_id order by turma_id;

commit;
