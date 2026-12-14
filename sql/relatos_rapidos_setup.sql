-- ============================================================
-- MÓDULO: Relatos Rápidos (ocorrências/observações por voz)
-- Tabela nova: relatos_rapidos. NÃO altera tabelas existentes.
-- Rode uma vez no SQL Editor do Supabase.
-- ============================================================
create table if not exists public.relatos_rapidos (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references auth.users(id) on delete cascade not null default auth.uid(),
  data date not null default current_date,
  turma_nome text null,              -- código da turma (ex: "7B"); as turmas do app são uma lista fixa, sem tabela
  alunos_envolvidos text[] default '{}',
  tipo text not null check (
    tipo in (
      'Pedagógico / Rendimento',
      'Comportamental / Disciplinar',
      'Atendimento / Conversa',
      'Destaque Positivo',
      'Infraestrutura / Material'
    )
  ),
  resumo text not null,
  relato_formal text not null,
  encaminhamento text null,
  transcricao_bruta text null,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

create index if not exists relatos_rapidos_user_data_idx on public.relatos_rapidos (user_id, data desc);

alter table public.relatos_rapidos enable row level security;

drop policy if exists "Usuários gerenciam seus próprios relatos" on public.relatos_rapidos;
create policy "Usuários gerenciam seus próprios relatos"
  on public.relatos_rapidos
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
