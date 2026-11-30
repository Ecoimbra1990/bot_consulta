update public.api_modules
   set label = 'Pessoa física (completa)',
       updated_at = now()
 where module_key = 'pf-cpf';

update public.api_modules
   set label = 'Pessoa jurídica (completa)',
       updated_at = now()
 where module_key = 'cnpj';

update public.api_modules
   set label = 'Veículos (completo)',
       updated_at = now()
 where module_key = 'placa-completa';

update public.api_modules
   set label = 'Consultar telefone (proprietário)',
       updated_at = now()
 where module_key = 'telefone';
