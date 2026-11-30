insert into public.api_modules (
  module_key, label, endpoint, cost_cents, margin_percent, source, payload_json,
  entity, key_type, mode, dataset_key, service_name, category, active, managed_by, menu_order
)
values (
  'cpf-f', 'CPF - Endereço completo', '/3', 135, 40, 'cpfcnpj',
  '{"provider":"cpfcnpj","package_id":3}', 'PF', 'cpf', 'full', null, '3',
  'CPF, CNPJ e crédito', true, 'admin', 15
)
on conflict (module_key) do update
  set label = excluded.label,
      endpoint = excluded.endpoint,
      source = excluded.source,
      payload_json = excluded.payload_json,
      entity = excluded.entity,
      key_type = excluded.key_type,
      mode = excluded.mode,
      dataset_key = excluded.dataset_key,
      service_name = excluded.service_name,
      category = excluded.category,
      managed_by = excluded.managed_by,
      menu_order = excluded.menu_order,
      updated_at = now();
