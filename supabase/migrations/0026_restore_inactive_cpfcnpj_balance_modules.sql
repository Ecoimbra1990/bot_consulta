insert into public.api_modules (
  module_key, label, endpoint, cost_cents, margin_percent, source, payload_json,
  entity, key_type, mode, dataset_key, service_name, category, active, managed_by, menu_order
)
values
  (
    'protestos-cartorio-nacional', 'CPF/CNPJ - Protestos em cartório', '/303', 450, 40.00,
    'cpfcnpj', '{"provider":"cpfcnpj","package_id":303}', 'DOCUMENTO', 'cpf_cnpj', 'full',
    null, '303', 'CPF, CNPJ e crédito', false, 'admin', 90
  ),
  (
    'credito-completo-pf-cadastro-positivo', 'CPF - Crédito e Cadastro Positivo', '/315', 1390, 30.15,
    'cpfcnpj', '{"provider":"cpfcnpj","package_id":315}', 'PF', 'cpf', 'full',
    null, '315', 'CPF, CNPJ e crédito', false, 'admin', 100
  )
on conflict (module_key) do nothing;
