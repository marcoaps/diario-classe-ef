-- ============================================================================
-- Prova IMPRESSA: prazo e desconto por atraso (mesma regra da Prova Online)
-- Rode no SQL Editor do Supabase (pode rodar mais de uma vez).
--
-- NÃO altera nenhuma nota: só acrescenta colunas e preenche o prazo das
-- avaliações do 4º bimestre de 2026 que ainda não tenham prazo.
-- ============================================================================

begin;

alter table avaliacoes add column if not exists prazo_integral timestamptz;
alter table avaliacoes add column if not exists faixas_atraso jsonb not null
  default '[{"dias":1,"percentual":80},{"dias":2,"percentual":60},{"dias":3,"percentual":50}]'::jsonb;

alter table avaliacoes_respostas add column if not exists entregue_em timestamptz;
alter table avaliacoes_respostas add column if not exists falta_justificada boolean not null default false;

-- 4º bimestre: 100% até 08/12 23:59 (Acre); 09/12 80%, 10/12 60%, 11/12 50%.
update avaliacoes
   set prazo_integral = '2026-12-08 23:59:00-05'
 where prazo_integral is null
   and criado_em >= '2026-01-01'
   and (trim(coalesce(bimestre::text, '')) like '4%' or titulo ~* '4\s*[º°o]?\s*bim');

commit;

notify pgrst, 'reload schema';

-- Conferência: avaliações que ficaram com prazo.
select titulo, turma_id, bimestre, prazo_integral at time zone 'America/Rio_Branco' as prazo_acre
  from avaliacoes
 where prazo_integral is not null
 order by titulo;
