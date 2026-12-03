-- Tentativa extra na prova online, liberada pelo professor para um aluno.
-- Rode no SQL Editor do Supabase. É aditivo: não apaga nem altera dados.

create table if not exists prova_tentativas_extras (
  prova_id uuid not null references provas(id) on delete cascade,
  turma_id text not null,
  aluno_numero integer not null,
  quantidade integer not null check (quantidade between 1 and 10),
  atualizado_em timestamptz not null default now(),
  primary key (prova_id, turma_id, aluno_numero)
);

alter table prova_tentativas_extras enable row level security;

-- Professor logado: tudo. Aluno (sem login): só LÊ, para a página saber o limite.
drop policy if exists prova_tentativas_extras_prof on prova_tentativas_extras;
create policy prova_tentativas_extras_prof on prova_tentativas_extras
  for all to authenticated using (true) with check (true);

drop policy if exists prova_tentativas_extras_anon_select on prova_tentativas_extras;
create policy prova_tentativas_extras_anon_select on prova_tentativas_extras
  for select to anon using (true);
