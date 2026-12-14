-- ============================================================================
-- SEGURANÇA — IA: correção da resposta dissertativa feita pelo aluno (/responder).
-- Rode ANTES de publicar o app novo. Só CRIA tabelas/função: nada existente muda.
--
-- A prova do aluno (sem login) chamava um repasse aberto da API da Anthropic.
-- Agora chama /api/corrigir-dissertativa, que só funciona se esta função
-- autorizar: aluno existe, código pessoal confere (quando a prova exige),
-- a questão é dessa prova e o limite diário não estourou.
-- ============================================================================
begin;

create table if not exists ia_uso_correcao (
  dia date not null default current_date,
  prova_id uuid not null,
  turma_id text not null,
  aluno_numero integer not null,
  usos integer not null default 0,
  primary key (dia, prova_id, turma_id, aluno_numero)
);
create table if not exists ia_uso_global (
  dia date primary key default current_date,
  usos integer not null default 0
);
alter table ia_uso_correcao enable row level security;
alter table ia_uso_global enable row level security;
revoke all on ia_uso_correcao from anon, authenticated;
revoke all on ia_uso_global from anon, authenticated;

create or replace function ia_autorizar_correcao(
  p_prova uuid, p_turma text, p_numero integer, p_questao uuid, p_letra text, p_codigo text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  c_limite_aluno constant integer := 60;    -- correções por aluno, por prova, por dia
  c_limite_global constant integer := 4000; -- correções no dia, somando todos
  v_prova provas%rowtype;
  v_q questoes%rowtype;
  v_sub jsonb;
  v_usos integer;
  v_glob integer;
begin
  if p_prova is null or p_questao is null or p_turma is null or p_numero is null then
    return jsonb_build_object('ok', false, 'motivo', 'dados');
  end if;

  select * into v_prova from provas where id = p_prova;
  if not found then return jsonb_build_object('ok', false, 'motivo', 'prova'); end if;

  if not exists (select 1 from alunos a where a.turma_id = p_turma and a.numero_chamada = p_numero) then
    return jsonb_build_object('ok', false, 'motivo', 'aluno');
  end if;

  if v_prova.exigir_codigo_aluno and not prova_conferir_codigo(p_turma, p_numero, p_codigo) then
    return jsonb_build_object('ok', false, 'motivo', 'codigo');
  end if;

  select * into v_q from questoes where id = p_questao and prova_id = p_prova;
  if not found or v_q.tipo not in ('dissertativa', 'composta') then
    return jsonb_build_object('ok', false, 'motivo', 'questao');
  end if;

  insert into ia_uso_global (dia, usos) values (current_date, 1)
    on conflict (dia) do update set usos = ia_uso_global.usos + 1
    returning usos into v_glob;
  if v_glob > c_limite_global then
    return jsonb_build_object('ok', false, 'motivo', 'limite_dia');
  end if;

  insert into ia_uso_correcao (dia, prova_id, turma_id, aluno_numero, usos)
    values (current_date, p_prova, p_turma, p_numero, 1)
    on conflict (dia, prova_id, turma_id, aluno_numero)
    do update set usos = ia_uso_correcao.usos + 1
    returning usos into v_usos;
  if v_usos > c_limite_aluno then
    return jsonb_build_object('ok', false, 'motivo', 'limite_aluno');
  end if;

  if v_q.tipo = 'composta' then
    select e into v_sub from jsonb_array_elements(coalesce(v_q.subitens, '[]'::jsonb)) e
     where e->>'letra' = p_letra limit 1;
    if v_sub is null then return jsonb_build_object('ok', false, 'motivo', 'questao'); end if;
    return jsonb_build_object('ok', true, 'enunciado', v_sub->>'enunciado',
      'pontos', v_q.pontos::numeric / greatest(jsonb_array_length(v_q.subitens), 1));
  end if;

  return jsonb_build_object('ok', true, 'enunciado', v_q.enunciado, 'pontos', v_q.pontos);
end $$;
grant execute on function ia_autorizar_correcao(uuid, text, integer, uuid, text, text) to anon, authenticated;

commit;
notify pgrst, 'reload schema';
