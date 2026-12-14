-- ============================================================================
-- SEGURANÇA — FASE 2A, PASSO 1: Portal do Aluno por funções do banco.
-- Rode ANTES de publicar o app novo. Só CRIA funções: não muda nem apaga nada,
-- e o app antigo continua funcionando.
--
--  * portal_dados_aluno(token, inicio, fim): devolve SÓ os dados do aluno dono
--    do token (notas, frequência, provas). O Portal passa a usar isto em vez de
--    ler as tabelas direto.
--  * portal_token_por_codigo(turma, nome, código): em "Consultar Notas e
--    Frequência" (tela /responder) o aluno agora precisa do CÓDIGO PESSOAL.
--    Antes bastava digitar o nome de qualquer colega.
-- ============================================================================
begin;

create or replace function portal_dados_aluno(p_token uuid, p_inicio date, p_fim date)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_aluno alunos%rowtype;
  v_respostas jsonb;
  v_prova_ids uuid[];
begin
  if p_token is null then return null; end if;
  select * into v_aluno from alunos where token_acesso = p_token limit 1;
  if not found then return null; end if;

  select coalesce(jsonb_agg(to_jsonb(r) order by r.enviado_em desc), '[]'::jsonb),
         coalesce(array_agg(distinct r.prova_id), '{}')
    into v_respostas, v_prova_ids
    from respostas r
   where r.turma_id = v_aluno.turma_id
     and lower(r.aluno_nome) = lower(v_aluno.nome);

  return jsonb_build_object(
    'aluno', jsonb_build_object(
      'id', v_aluno.id, 'nome', v_aluno.nome, 'turma_id', v_aluno.turma_id,
      'numero_chamada', v_aluno.numero_chamada, 'token_acesso', v_aluno.token_acesso),
    'notas', coalesce((
      select jsonb_agg(jsonb_build_object('bimestre', n.bimestre, 'nota', n.nota))
        from notas n
       where n.turma = v_aluno.turma_id and lower(n.nome) = lower(v_aluno.nome)), '[]'::jsonb),
    'frequencia', coalesce((
      select jsonb_agg(jsonb_build_object('data', f.data, 'presente', f.presente, 'participacao', f.participacao))
        from frequencia f
       where f.aluno_id = v_aluno.id and f.data between p_inicio and p_fim), '[]'::jsonb),
    'respostas', v_respostas,
    'provas', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'titulo', p.titulo))
        from provas p where p.id = any(v_prova_ids)), '[]'::jsonb),
    'questoes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', q.id, 'prova_id', q.prova_id, 'enunciado', q.enunciado,
               'imagem_base64', q.imagem_base64, 'tipo', q.tipo, 'opcoes', q.opcoes,
               'resposta_correta', q.resposta_correta, 'pontos', q.pontos, 'ordem', q.ordem)
             order by q.ordem)
        from questoes q where q.prova_id = any(v_prova_ids)), '[]'::jsonb)
  );
end $$;
grant execute on function portal_dados_aluno(uuid, date, date) to anon, authenticated;

create or replace function portal_token_por_codigo(p_turma text, p_nome text, p_codigo text)
returns uuid
language sql stable security definer set search_path = public as $$
  select a.token_acesso
    from alunos a
    join aluno_codigos_prova c on c.aluno_id = a.id::text
   where a.turma_id = p_turma
     and lower(regexp_replace(btrim(a.nome), '\s+', ' ', 'g'))
       = lower(regexp_replace(btrim(coalesce(p_nome, '')), '\s+', ' ', 'g'))
     and c.codigo = upper(regexp_replace(coalesce(p_codigo, ''), '[^A-Za-z0-9]', '', 'g'))
   limit 1
$$;
grant execute on function portal_token_por_codigo(text, text, text) to anon, authenticated;

commit;
notify pgrst, 'reload schema';
