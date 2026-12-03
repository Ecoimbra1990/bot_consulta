insert into public.api_modules (
  module_key, label, endpoint, cost_cents, margin_percent, source, payload_json,
  entity, key_type, mode, dataset_key, service_name, category, active, managed_by, menu_order
)
values (
  'veiculo-base-nacional', 'Veículo - Base Nacional', '/consulta/veiculos/credits', 180, 25.00,
  'apibrasil', '{"provider":"apibrasil","api_type":"nacional"}', 'VEICULO', 'placa', 'full',
  null, 'nacional', 'Veículos', true, 'admin', 115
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
      active = excluded.active,
      managed_by = excluded.managed_by,
      menu_order = excluded.menu_order,
      updated_at = now();

delete from public.api_modules
where module_key = 'bin-nacional-completa';

delete from public.query_cache;
