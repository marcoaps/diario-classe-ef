-- VIRADA DE ANO 2026 → 2027 — PASSO 2b: APAGAR OS TRABALHOS DE 2026
-- Rode no SQL Editor do Supabase. Os registros de entrega já foram zerados no passo 2;
-- aqui saem os próprios trabalhos (títulos/valores), que ficariam como "pendentes"
-- para os alunos que mudaram de turma.
-- NÃO mexe em avaliacoes nem provas (ficam como banco de provas reaproveitável).
-- Trava: só apaga se a cópia trabalhos_bkp2026 existir e tiver o mesmo nº de linhas.

begin;

do $$
declare n_orig bigint; n_copia bigint;
begin
  if to_regclass('public.trabalhos_bkp2026') is null then
    raise exception 'ABORTADO: falta a cópia trabalhos_bkp2026. Rode o passo 1.';
  end if;
  select count(*) into n_orig  from public.trabalhos;
  select count(*) into n_copia from public.trabalhos_bkp2026;
  if n_orig <> n_copia then
    raise exception 'ABORTADO: trabalhos tem % linhas e a cópia tem %.', n_orig, n_copia;
  end if;
end $$;

delete from trabalhos_registros;  -- já vazio; garante que não sobra registro órfão
delete from trabalhos;

select (select count(*) from trabalhos) as trabalhos,
       (select count(*) from trabalhos_bkp2026) as trabalhos_no_backup;

commit;
