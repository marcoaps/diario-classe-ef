-- ============================================================================
-- SEGURANÇA — FASE 2C: fecha a ESCRITA anônima em avaliacoes_respostas.
-- Rode SÓ DEPOIS de o app novo estar publicado (api/salvar-resposta.ts agora
-- exige o login do professor). A LEITURA continua como está (fase 2B).
--
-- Antes: qualquer pessoa podia inserir e alterar as respostas lidas das folhas.
-- Depois: só o professor logado (policy auth_all_* já existente).
-- ============================================================================
begin;
drop policy if exists public_update_respostas on avaliacoes_respostas;
drop policy if exists public_write_respostas on avaliacoes_respostas;
commit;
notify pgrst, 'reload schema';

-- VOLTAR ATRÁS:
--   create policy public_write_respostas on avaliacoes_respostas for insert to anon with check (true);
--   create policy public_update_respostas on avaliacoes_respostas for update to anon using (true) with check (true);
