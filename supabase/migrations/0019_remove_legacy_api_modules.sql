delete from public.api_modules
where module_key not in (
  'cpf-lookalike',
  'cpf-h',
  'cpf-programas-sociais',
  'cpf-cns',
  'cpf-cnh',
  'cnpj-c',
  'bin-nacional-completa',
  'leilao-plus',
  'protestos-cartorio-nacional',
  'credito-completo-pf-cadastro-positivo'
);
