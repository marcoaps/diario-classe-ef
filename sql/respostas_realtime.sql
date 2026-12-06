-- Painel ao Vivo - Provas: liga o Realtime na tabela de respostas da prova online.
-- Rodar uma vez no SQL Editor do Supabase. Sem isso o painel continua funcionando,
-- só que atualiza sozinho a cada 45 segundos em vez de na hora.
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'respostas') then
    alter publication supabase_realtime add table public.respostas;
  end if;
end $$;
