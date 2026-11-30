alter table public.api_modules
  add column if not exists margin_percent numeric(5,2) not null default 50.00;

alter table public.api_modules
  drop constraint if exists api_modules_margin_percent_check;

alter table public.api_modules
  add constraint api_modules_margin_percent_check
  check (margin_percent > 0 and margin_percent < 100);

update public.api_modules
set cost_cents = case module_key
      when 'cpf-programas-sociais' then 17
      when 'cpf-h' then 23
      when 'cpf-cns' then 24
      when 'cpf-lookalike' then 27
      when 'cnpj-c' then 36
      when 'cpf-cnh' then 50
      when 'bin-nacional-completa' then 290
      when 'protestos-cartorio-nacional' then 450
      when 'credito-completo-pf-cadastro-positivo' then 1390
      when 'leilao-plus' then 2390
    end,
    margin_percent = case module_key
      when 'cpf-programas-sociais' then 66.00
      when 'cpf-h' then 61.67
      when 'cpf-cns' then 60.00
      when 'cpf-lookalike' then 61.43
      when 'cnpj-c' then 60.00
      when 'cpf-cnh' then 58.33
      when 'bin-nacional-completa' then 40.82
      when 'protestos-cartorio-nacional' then 40.00
      when 'credito-completo-pf-cadastro-positivo' then 30.15
      when 'leilao-plus' then 27.36
    end
where module_key in (
  'cpf-programas-sociais',
  'cpf-h',
  'cpf-cns',
  'cpf-lookalike',
  'cnpj-c',
  'cpf-cnh',
  'bin-nacional-completa',
  'protestos-cartorio-nacional',
  'credito-completo-pf-cadastro-positivo',
  'leilao-plus'
);
