alter table public.api_modules
  add column if not exists category text;

update public.api_modules
   set category = case
     when module_key in ('bin-nacional-completa', 'leilao-plus') then 'Veículos'
     else 'CPF, CNPJ e crédito'
   end
 where category is null;

update public.api_modules
   set label = case module_key
     when 'cpf-lookalike' then 'CPF - Consulta básica'
     when 'cpf-h' then 'CPF - Relacionamentos'
     when 'cpf-programas-sociais' then 'CPF - Programas sociais'
     when 'cpf-cns' then 'CPF - Cartão Nacional de Saúde (CNS)'
     when 'cpf-cnh' then 'CPF - Carteira de Habilitação (CNH)'
     when 'cnpj-c' then 'CNPJ - Consulta cadastral'
     when 'bin-nacional-completa' then 'Veículo - Dados completos pela placa'
     when 'leilao-plus' then 'Veículo - Histórico de leilão'
     when 'protestos-cartorio-nacional' then 'CPF/CNPJ - Protestos em cartório'
     when 'credito-completo-pf-cadastro-positivo' then 'CPF - Crédito e Cadastro Positivo'
     else label
   end
 where module_key in (
   'cpf-lookalike', 'cpf-h', 'cpf-programas-sociais', 'cpf-cns', 'cpf-cnh',
   'cnpj-c', 'bin-nacional-completa', 'leilao-plus',
   'protestos-cartorio-nacional', 'credito-completo-pf-cadastro-positivo'
 );

insert into public.api_modules (
  module_key, label, endpoint, cost_cents, margin_percent, source, payload_json,
  entity, key_type, mode, dataset_key, service_name, category, active, managed_by, menu_order
)
values
  ('dados-busca-telefone', 'Telefone - Busca cadastral', '/consulta/dados-busca-telefone/credits', 440, 25, 'apibrasil', '{"provider":"apibrasil","api_type":"dados-busca-telefone"}', 'TELEFONE', 'telefone', 'full', null, 'dados-busca-telefone', 'CPF, CNPJ e telefone', true, 'admin', 110),
  ('multas-renainf', 'Veículo - Multas RENAINF', '/consulta/veiculos/credits', 345, 25, 'apibrasil', '{"provider":"apibrasil","api_type":"renainf"}', 'VEICULO', 'placa', 'full', null, 'renainf', 'Veículos', true, 'admin', 120),
  ('restricoes-veiculares', 'Veículo - Restrições veiculares', '/consulta/veiculos/credits', 429, 25, 'apibrasil', '{"provider":"apibrasil","api_type":"restricoes-veiculares"}', 'VEICULO', 'placa', 'full', null, 'restricoes-veiculares', 'Veículos', true, 'admin', 130),
  ('documento-crlv-ba', 'Veículo - CRLV da Bahia em PDF', '/consulta/veiculos/credits', 3000, 25, 'apibrasil', '{"provider":"apibrasil","api_type":"documento-crlv-ba"}', 'VEICULO', 'placa', 'full', null, 'documento-crlv-ba', 'Veículos', true, 'admin', 140),
  ('cadin-estadual', 'CADIN Estadual de Inadimplentes', '/consulta/cpf/credits', 79, 25, 'apibrasil', '{"provider":"apibrasil","api_type":"cadin-estadual"}', 'DOCUMENTO', 'cpf_cnpj', 'full', null, 'cadin-estadual', 'Certidões estaduais e municipais', true, 'admin', 150),
  ('trf-certidao', 'Certidão da Justiça Federal (TRF)', '/consulta/cpf/credits', 79, 25, 'apibrasil', '{"provider":"apibrasil","api_type":"trf-certidao"}', 'DOCUMENTO', 'cpf_cnpj', 'full', null, 'trf-certidao', 'Certidões federais', true, 'admin', 160),
  ('trt-consulta', 'Certidão de Ações Trabalhistas (TRT)', '/consulta/cpf/credits', 139, 25, 'apibrasil', '{"provider":"apibrasil","api_type":"trt-consulta"}', 'DOCUMENTO', 'cpf_cnpj', 'full', null, 'trt-consulta', 'Certidões estaduais e municipais', true, 'admin', 170),
  ('pf-antecedentes', 'Certidão de Antecedentes da Polícia Federal', '/consulta/cpf/credits', 79, 25, 'apibrasil', '{"provider":"apibrasil","api_type":"pf-antecedentes"}', 'PF', 'cpf', 'full', null, 'pf-antecedentes', 'Certidões federais', true, 'admin', 180),
  ('tse-crimes-eleitorais', 'Certidão de Crimes Eleitorais', '/consulta/cpf/credits', 79, 25, 'apibrasil', '{"provider":"apibrasil","api_type":"tse-crimes-eleitorais"}', 'PF', 'cpf', 'full', null, 'tse-crimes-eleitorais', 'Certidões eleitorais', true, 'admin', 190),
  ('tse-quitacao-eleitoral', 'Certidão de Quitação Eleitoral', '/consulta/cpf/credits', 79, 25, 'apibrasil', '{"provider":"apibrasil","api_type":"tse-quitacao-eleitoral"}', 'PF', 'cpf', 'full', null, 'tse-quitacao-eleitoral', 'Certidões eleitorais', true, 'admin', 200),
  ('tj-certidao', 'Certidão dos Tribunais de Justiça', '/consulta/cpf/credits', 79, 25, 'apibrasil', '{"provider":"apibrasil","api_type":"tj-certidao"}', 'DOCUMENTO', 'cpf_cnpj', 'full', null, 'tj-certidao', 'Certidões estaduais e municipais', true, 'admin', 210),
  ('certidao-negativa-de-debitos', 'Certidão Estadual PF', '/consulta/cpf/credits', 180, 25, 'apibrasil', '{"provider":"apibrasil","api_type":"certidao-negativa-de-debitos"}', 'PF', 'cpf', 'full', null, 'certidao-negativa-de-debitos', 'Certidões estaduais e municipais', true, 'admin', 220),
  ('certidao-negativa-de-debitos-pj', 'Certidão Estadual PJ', '/consulta/cpf/credits', 180, 25, 'apibrasil', '{"provider":"apibrasil","api_type":"certidao-negativa-de-debitos-pj"}', 'EMPRESA', 'cnpj', 'full', null, 'certidao-negativa-de-debitos-pj', 'Certidões estaduais e municipais', true, 'admin', 230),
  ('certidao-negativa-cnj', 'Certidão Negativa CNJ PF', '/consulta/cpf/credits', 154, 25, 'apibrasil', '{"provider":"apibrasil","api_type":"certidao-negativa-cnj"}', 'PF', 'cpf', 'full', null, 'certidao-negativa-cnj', 'Certidões federais', true, 'admin', 240),
  ('stm-certidao', 'Certidão Negativa da Justiça Militar da União', '/consulta/cpf/credits', 79, 25, 'apibrasil', '{"provider":"apibrasil","api_type":"stm-certidao"}', 'PF', 'cpf', 'full', null, 'stm-certidao', 'Certidões federais', true, 'admin', 250),
  ('cnd-municipal', 'Certidão Negativa de Débitos Municipais', '/consulta/cpf/credits', 79, 25, 'apibrasil', '{"provider":"apibrasil","api_type":"cnd-municipal"}', 'DOCUMENTO', 'cpf_cnpj', 'full', null, 'cnd-municipal', 'Certidões estaduais e municipais', true, 'admin', 260),
  ('mpf-certidao', 'Certidão Negativa do Ministério Público Federal', '/consulta/cpf/credits', 79, 25, 'apibrasil', '{"provider":"apibrasil","api_type":"mpf-certidao"}', 'DOCUMENTO', 'cpf_cnpj', 'full', null, 'mpf-certidao', 'Certidões federais', true, 'admin', 270),
  ('ccd-pf', 'Certidão Conjunta de Débitos Federais (PF)', '/consulta/cpf/credits', 95, 25, 'apibrasil', '{"provider":"apibrasil","api_type":"ccd-pf"}', 'PF', 'cpf', 'full', null, 'ccd-pf', 'Certidões federais', true, 'admin', 280),
  ('ccd-pj', 'Certidão Conjunta de Débitos PJ', '/consulta/cnpj/credits', 192, 25, 'apibrasil', '{"provider":"apibrasil","api_type":"ccd-pj"}', 'EMPRESA', 'cnpj', 'full', null, 'ccd-pj', 'Certidões federais', true, 'admin', 290),
  ('bolsa-familia-nis', 'Parcelas do Bolsa Família por NIS', '/consulta/cpf/credits', 79, 25, 'apibrasil', '{"provider":"apibrasil","api_type":"bolsa-familia-nis"}', 'NIS', 'nis', 'full', null, 'bolsa-familia-nis', 'Benefícios sociais', true, 'admin', 300),
  ('bpc', 'Parcelas do BPC - Benefício Assistencial', '/consulta/cpf/credits', 79, 25, 'apibrasil', '{"provider":"apibrasil","api_type":"bpc"}', 'PF', 'cpf', 'full', null, 'bpc', 'Benefícios sociais', true, 'admin', 310)
on conflict (module_key) do update
  set label = excluded.label,
      endpoint = excluded.endpoint,
      source = excluded.source,
      payload_json = excluded.payload_json,
      entity = excluded.entity,
      key_type = excluded.key_type,
      mode = excluded.mode,
      service_name = excluded.service_name,
      category = excluded.category,
      managed_by = excluded.managed_by,
      updated_at = now();

delete from public.query_cache;
