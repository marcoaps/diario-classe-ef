-- ============================================================================
-- SEGURANÇA — FASE 1: fecha ESCRITA anônima em notas, provas e questões.
-- Rode no SQL Editor do Supabase (pode rodar mais de uma vez).
--
-- Antes: qualquer pessoa com a chave pública do app podia
--   * ler, ALTERAR, INSERIR e APAGAR notas   (policy allow_all, role public)
--   * APAGAR e criar provas                  (Permitir deleção / inserção)
--   * criar questões                         (Permitir inserção)
-- Depois: só o professor logado (role authenticated) escreve nessas tabelas.
-- A LEITURA continua como está (o Portal do Aluno e a página dos líderes ainda
-- dependem dela; ela é a Fase 2). O envio de prova pelo aluno não muda.
-- ============================================================================
begin;

-- NOTAS ---------------------------------------------------------------------
drop policy if exists allow_all on notas;
drop policy if exists notas_prof on notas;
create policy notas_prof on notas
  for all to authenticated using (true) with check (true);

-- PROVAS --------------------------------------------------------------------
drop policy if exists "Permitir deleção" on provas;
drop policy if exists "Permitir inserção" on provas;
drop policy if exists provas_prof_insert on provas;
drop policy if exists provas_prof_delete on provas;
create policy provas_prof_insert on provas for insert to authenticated with check (true);
create policy provas_prof_delete on provas for delete to authenticated using (true);

-- QUESTÕES ------------------------------------------------------------------
drop policy if exists "Permitir inserção" on questoes;
drop policy if exists questoes_prof on questoes;
create policy questoes_prof on questoes
  for all to authenticated using (true) with check (true);

commit;
notify pgrst, 'reload schema';

-- ============================================================================
-- VOLTAR ATRÁS (só se algo do app do professor parar de funcionar):
--   begin;
--   create policy allow_all on notas for all to public using (true) with check (true);
--   create policy "Permitir deleção" on provas for delete to public using (true);
--   create policy "Permitir inserção" on provas for insert to public with check (true);
--   create policy "Permitir inserção" on questoes for insert to public with check (true);
--   commit;
-- ============================================================================
