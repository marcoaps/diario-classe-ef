-- ============================================================================
-- SEGURANÇA — FASE 2A, PASSO 2: esconde o token_acesso de quem não é professor.
-- Rode SÓ DEPOIS de o app novo estar publicado e o Portal testado.
--
-- Antes: qualquer pessoa com a chave pública listava alunos?select=nome,token_acesso
-- e abria o Portal de TODOS os alunos. Depois: só o professor logado lê o token.
-- O Portal e "Consultar Notas e Frequência" já usam funções do banco (passo 1).
-- ============================================================================
begin;

-- Regra redundante que citava o token (a outra, "true", já libera a leitura).
drop policy if exists portal_aluno_acesso on alunos;

-- anon passa a ler todas as colunas de alunos MENOS token_acesso.
revoke select on public.alunos from anon;
do $$
declare cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'alunos' and column_name <> 'token_acesso';
  execute format('grant select (%s) on public.alunos to anon', cols);
end $$;

commit;
notify pgrst, 'reload schema';

-- VOLTAR ATRÁS (se alguma tela sem login parar): grant select on public.alunos to anon;
