alter table public.api_modules
  add column if not exists provider_balance integer;

alter table public.api_modules
  alter column source set default 'cpfcnpj';

insert into public.api_modules (
  module_key, label, endpoint, cost_cents, source, payload_json,
  entity, key_type, mode, dataset_key, service_name, active, managed_by, menu_order
)
values
  ('cpf-lookalike', 'CPF Lookalike (#21)', '/21', 0, 'cpfcnpj', '{"package_id":21}', 'PF', 'cpf', 'full', null, '21', true, 'admin', 10),
  ('cpf-h', 'CPF H — Relacionamentos (#14)', '/14', 0, 'cpfcnpj', '{"package_id":14}', 'PF', 'cpf', 'full', null, '14', true, 'admin', 20),
  ('cpf-programas-sociais', 'CPF Programas Sociais (#22)', '/22', 0, 'cpfcnpj', '{"package_id":22}', 'PF', 'cpf', 'full', null, '22', true, 'admin', 30),
  ('cpf-cns', 'CPF CNS (#24)', '/24', 0, 'cpfcnpj', '{"package_id":24}', 'PF', 'cpf', 'full', null, '24', true, 'admin', 40),
  ('cpf-cnh', 'CPF CNH (#29)', '/29', 0, 'cpfcnpj', '{"package_id":29}', 'PF', 'cpf', 'full', null, '29', true, 'admin', 50),
  ('cnpj-c', 'CNPJ C (#10)', '/10', 0, 'cpfcnpj', '{"package_id":10}', 'EMPRESA', 'cnpj', 'full', null, '10', true, 'admin', 60),
  ('bin-nacional-completa', 'Bin Nacional Completa (#503)', '/503', 0, 'cpfcnpj', '{"package_id":503}', 'VEICULO', 'placa', 'full', null, '503', true, 'admin', 70),
  ('leilao-plus', 'Leilão Plus (#513)', '/513', 0, 'cpfcnpj', '{"package_id":513}', 'VEICULO', 'placa', 'full', null, '513', true, 'admin', 80),
  ('protestos-cartorio-nacional', 'Protestos em Cartório Nacional (#303)', '/303', 0, 'cpfcnpj', '{"package_id":303}', 'DOCUMENTO', 'cpf_cnpj', 'full', null, '303', true, 'admin', 90),
  ('credito-completo-pf-cadastro-positivo', 'Crédito Completo PF + Cadastro Positivo (#315)', '/315', 0, 'cpfcnpj', '{"package_id":315}', 'PF', 'cpf', 'full', null, '315', true, 'admin', 100)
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
      active = excluded.active,
      managed_by = excluded.managed_by,
      menu_order = excluded.menu_order,
      updated_at = now();

update public.api_modules
   set active = false,
       updated_at = now()
 where source is distinct from 'cpfcnpj'
    or module_key not in (
      'cpf-lookalike', 'cpf-h', 'cpf-programas-sociais', 'cpf-cns', 'cpf-cnh',
      'cnpj-c', 'bin-nacional-completa', 'leilao-plus',
      'protestos-cartorio-nacional', 'credito-completo-pf-cadastro-positivo'
    );

delete from public.query_cache;

do $$
begin
  begin
    perform cron.unschedule('sync-api-catalog');
  exception when others then
    null;
  end;
end
$$;
