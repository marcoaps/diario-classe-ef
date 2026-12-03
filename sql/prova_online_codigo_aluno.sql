-- ============================================================================
-- Prova Online: nome vindo da lista da turma + código pessoal do aluno
-- Rode no SQL Editor do Supabase (pode rodar mais de uma vez).
--
-- NÃO altera respostas nem notas já enviadas.
--  * Envio sem login: o nome gravado é sempre o da lista da turma; turma + nº
--    que não existem são recusados.
--  * Código pessoal: só é cobrado nas provas com "exigir_codigo_aluno" ligado
--    (o professor liga em "Alunos para a Prova", depois de entregar os códigos).
--  * Os códigos ficam numa tabela que o aluno (sem login) não consegue ler.
-- ============================================================================

begin;

alter table provas add column if not exists exigir_codigo_aluno boolean not null default false;

create table if not exists aluno_codigos_prova (
  aluno_id text primary key,
  codigo text not null check (codigo ~ '^[A-HJ-NP-Z2-9]{5}$'),
  criado_em timestamptz not null default now()
);
alter table aluno_codigos_prova enable row level security;
-- Só o professor logado lê e grava. Nenhuma policy para o aluno.
revoke all on aluno_codigos_prova from anon;
grant select, insert, update, delete on aluno_codigos_prova to authenticated;
drop policy if exists aluno_codigos_prova_prof on aluno_codigos_prova;
create policy aluno_codigos_prova_prof on aluno_codigos_prova
  for all to authenticated using (true) with check (true);

-- 5 caracteres, sem os que se confundem: 0, O, 1 e I.
create or replace function prova_novo_codigo_aluno() returns text
language sql volatile as $$
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789',
                           1 + get_byte(uuid_send(gen_random_uuid()), 0) % 32, 1), '')
    from generate_series(1, 5)
$$;

-- Cria o código de quem ainda não tem. Não muda código já entregue.
create or replace function prova_gerar_codigos_alunos() returns integer
language plpgsql security invoker set search_path = public as $$
declare
  v_qtd integer;
begin
  insert into aluno_codigos_prova (aluno_id, codigo)
  select a.id::text, prova_novo_codigo_aluno() from alunos a
   where not exists (select 1 from aluno_codigos_prova c where c.aluno_id = a.id::text)
  on conflict (aluno_id) do nothing;
  get diagnostics v_qtd = row_count;
  return v_qtd;
end $$;
revoke execute on function prova_gerar_codigos_alunos() from public, anon;
grant execute on function prova_gerar_codigos_alunos() to authenticated;

-- Confere turma + nº + código. Só responde sim ou não.
create or replace function prova_conferir_codigo(p_turma text, p_numero integer, p_codigo text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from alunos a
      join aluno_codigos_prova c on c.aluno_id = a.id::text
     where a.turma_id = p_turma and a.numero_chamada = p_numero
       and c.codigo = upper(regexp_replace(coalesce(p_codigo, ''), '[^A-Za-z0-9]', '', 'g'))
  )
$$;
grant execute on function prova_conferir_codigo(text, integer, text) to anon, authenticated;

-- O código viaja junto com o envio e é apagado antes de gravar.
alter table respostas add column if not exists codigo_aluno text;
alter table respostas drop constraint if exists respostas_codigo_nunca_gravado;
alter table respostas add constraint respostas_codigo_nunca_gravado check (codigo_aluno is null);

create or replace function respostas_conferir_identidade() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_nome text;
begin
  -- Professor logado (e o próprio SQL Editor) não passam pela conferência.
  if auth.role() is distinct from 'anon' then
    new.codigo_aluno := null;
    return new;
  end if;

  select a.nome into v_nome from alunos a
   where a.turma_id = new.turma_id and a.numero_chamada = new.aluno_numero
   limit 1;
  if v_nome is null then
    raise exception 'ALUNO_NAO_ENCONTRADO';
  end if;

  if exists (select 1 from provas p where p.id = new.prova_id and p.exigir_codigo_aluno)
     and not prova_conferir_codigo(new.turma_id, new.aluno_numero, new.codigo_aluno) then
    raise exception 'CODIGO_INVALIDO';
  end if;

  new.aluno_nome := v_nome;
  new.codigo_aluno := null;
  return new;
end $$;

drop trigger if exists respostas_identidade on respostas;
create trigger respostas_identidade
  before insert on respostas
  for each row execute function respostas_conferir_identidade();

commit;

-- Faz a API do Supabase enxergar a coluna e as funções novas na hora.
notify pgrst, 'reload schema';
