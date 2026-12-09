-- VIRADA DE ANO 2026 → 2027 — PASSO 1: BACKUP (não apaga nada)
-- Rode no SQL Editor do Supabase. É seguro rodar mais de uma vez:
-- se a cópia já existe, ela é mantida e NÃO é sobrescrita.
--
-- Cria uma cópia de cada tabela com o sufixo _bkp2026 (ex.: notas -> notas_bkp2026).
-- Tabelas que não existirem no seu banco são ignoradas.
-- As cópias ficam bloqueadas para o app/anon (RLS ligado, sem acesso público):
-- só você, pelo painel do Supabase, enxerga.

do $$
declare
  t text;
  destino text;
  tabelas text[] := array[
    -- alunos
    'alunos','alunos_especiais','aluno_codigos_prova',
    -- dados do ano
    'notas','frequencia','trabalhos','trabalhos_registros','conteudo_aulas',
    'avaliacoes','avaliacoes_respostas','avaliacoes_respostas_ajustes','folhas_respostas',
    'provas','respostas',
    'prova_alunos_autorizados','prova_tentativas_extras','prova_faltas_justificadas','prova_envios_iniciados',
    'interclasses_inscricoes','interclasses_jogos','interclasses_campeonatos','interclasses_sumulas',
    'interclasses_configuracoes','interclasses_elegibilidade','interclasses_times_codigos',
    'rodizio_sessoes','rodizio_times','rodizio_times_jogadores','rodizio_jogos','rodizio_sumulas',
    'torneio_times','torneio_jogadores','futsal_escalacoes',
    -- seu material (não será apagado, mas fica copiado também)
    'questoes','banco_questoes','exercicios_fixacao','charges_didaticas','personagens_charges'
  ];
begin
  foreach t in array tabelas loop
    destino := t || '_bkp2026';
    if to_regclass('public.' || t) is null then
      raise notice 'IGNORADA (não existe): %', t;
    elsif to_regclass('public.' || destino) is not null then
      raise notice 'JÁ EXISTE, mantida: %', destino;
    else
      execute format('create table public.%I as table public.%I', destino, t);
      execute format('alter table public.%I enable row level security', destino);
      execute format('revoke all on public.%I from anon, authenticated', destino);
      raise notice 'COPIADA: % -> %', t, destino;
    end if;
  end loop;
end $$;

-- ── CONFERÊNCIA ──────────────────────────────────────────────────────────────
-- Compara quantas linhas tem em cada original e em cada cópia.
-- A coluna "ok" tem que ser true em todas as linhas antes de seguir para o passo 2.
select
  replace(c.relname, '_bkp2026', '')                                   as tabela,
  (xpath('/row/c/text()',
     query_to_xml(format('select count(*) as c from public.%I',
                         replace(c.relname, '_bkp2026', '')), false, true, '')))[1]::text::int as linhas_original,
  (xpath('/row/c/text()',
     query_to_xml(format('select count(*) as c from public.%I', c.relname), false, true, '')))[1]::text::int as linhas_copia,
  (
    (xpath('/row/c/text()',
       query_to_xml(format('select count(*) as c from public.%I',
                           replace(c.relname, '_bkp2026', '')), false, true, '')))[1]::text::int
    =
    (xpath('/row/c/text()',
       query_to_xml(format('select count(*) as c from public.%I', c.relname), false, true, '')))[1]::text::int
  )                                                                    as ok
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind = 'r'
  and c.relname like '%\_bkp2026'
  and to_regclass('public.' || replace(c.relname, '_bkp2026', '')) is not null
order by 1;
