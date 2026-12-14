-- ============================================================================
-- Prova Online: segurança para 2027 (conclui prova_online_codigo_aluno.sql)
-- Rode no SQL Editor do Supabase (pode rodar mais de uma vez).
-- Pré-requisito: sql/prova_online_codigo_aluno.sql já rodado.
--
--  1) Toda prova NOVA já nasce exigindo o código pessoal do aluno.
--     (Provas antigas não mudam.)
--  2) Gera o código de todo aluno que ainda não tem (alunos novos de 2027).
--  3) Tentativa apagada pelo professor é arquivada (nada some sem rastro).
-- NÃO altera respostas nem notas existentes.
-- ============================================================================

begin;

-- 1) Padrão seguro para provas novas.
alter table provas alter column exigir_codigo_aluno set default true;

-- 2) Código para quem ainda não tem (não muda código já entregue).
select prova_gerar_codigos_alunos();

-- 3) Arquivo das tentativas apagadas (só o professor logado lê).
create table if not exists respostas_excluidas (
  id uuid primary key default gen_random_uuid(),
  excluida_em timestamptz not null default now(),
  prova_id uuid,
  turma_id text,
  aluno_numero integer,
  aluno_nome text,
  nota numeric,
  enviado_em timestamptz,
  dados jsonb not null
);
alter table respostas_excluidas enable row level security;
revoke all on respostas_excluidas from anon;
grant select on respostas_excluidas to authenticated;
drop policy if exists respostas_excluidas_prof on respostas_excluidas;
create policy respostas_excluidas_prof on respostas_excluidas
  for select to authenticated using (true);

create or replace function respostas_arquivar_exclusao() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into respostas_excluidas (prova_id, turma_id, aluno_numero, aluno_nome, nota, enviado_em, dados)
  values (old.prova_id, old.turma_id, old.aluno_numero, old.aluno_nome, old.nota, old.enviado_em, to_jsonb(old));
  return old;
end $$;

drop trigger if exists respostas_arquivo_exclusao on respostas;
create trigger respostas_arquivo_exclusao
  before delete on respostas
  for each row execute function respostas_arquivar_exclusao();

commit;

notify pgrst, 'reload schema';
