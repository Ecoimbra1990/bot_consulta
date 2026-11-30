update public.api_modules
   set active = false,
       updated_at = now()
 where module_key not in ('pf-cpf', 'cnpj', 'placa-completa', 'telefone');

update public.api_modules
    set label = 'Pessoa física (completa)',
        entity = 'PF',
        key_type = 'cpf',
       mode = 'full',
       source = 'apibrasil',
       endpoint = '/consulta/cpf/credits',
       service_name = 'dados-cadastrais',
       dataset_key = null,
       active = true,
       menu_order = 10,
       payload_json = coalesce(payload_json, '{}'::jsonb)
         || '{"entity":"PF","key_type":"cpf","mode":"full","service_name":"dados-cadastrais"}'::jsonb,
       updated_at = now()
 where module_key = 'pf-cpf';

update public.api_modules
    set label = 'Pessoa jurídica (completa)',
        entity = 'EMPRESA',
        key_type = 'cnpj',
       mode = 'full',
       source = 'verifica-online',
       endpoint = '/datasets/cnpj_dados_basicos/queries',
       service_name = 'cnpj_dados_basicos',
       dataset_key = 'cnpj_dados_basicos',
       active = true,
       menu_order = 20,
       payload_json = coalesce(payload_json, '{}'::jsonb)
         || '{"entity":"EMPRESA","key_type":"cnpj","mode":"full","dataset_key":"cnpj_dados_basicos","service_name":"cnpj_dados_basicos"}'::jsonb,
       updated_at = now()
 where module_key = 'cnpj';

update public.api_modules
    set label = 'Veículos (completo)',
        entity = 'VEICULO',
        key_type = 'placa',
       mode = 'full',
       source = 'verifica-online',
       endpoint = '/datasets/veicular_completa/queries',
       service_name = 'veicular_completa',
       dataset_key = 'veicular_completa',
       active = true,
       menu_order = 30,
       payload_json = coalesce(payload_json, '{}'::jsonb)
         || '{"entity":"VEICULO","key_type":"placa","mode":"full","dataset_key":"veicular_completa","service_name":"veicular_completa"}'::jsonb,
       updated_at = now()
 where module_key = 'placa-completa';

update public.api_modules
    set label = 'Consultar telefone (proprietário)',
        entity = 'TELEFONE',
        key_type = 'telefone',
       mode = 'full',
       source = 'apibrasil',
       endpoint = '/consulta/cpf-cnpj-pelo-telefone/credits',
       service_name = 'cpf-cnpj-pelo-telefone',
       dataset_key = null,
       active = true,
       menu_order = 40,
       payload_json = coalesce(payload_json, '{}'::jsonb)
         || '{"entity":"TELEFONE","key_type":"telefone","mode":"full","service_name":"cpf-cnpj-pelo-telefone"}'::jsonb,
       updated_at = now()
 where module_key = 'telefone';

delete from public.query_cache;
