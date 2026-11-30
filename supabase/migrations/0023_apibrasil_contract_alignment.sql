update public.api_modules
   set endpoint = '/consulta/cnpj/credits',
       updated_at = now()
 where module_key = 'certidao-negativa-de-debitos-pj'
   and endpoint is distinct from '/consulta/cnpj/credits';

update public.api_modules
   set service_name = 'antecedentes-criminais-pf',
       payload_json = coalesce(payload_json, '{}'::jsonb)
         || '{"api_type":"antecedentes-criminais-pf"}'::jsonb,
       updated_at = now()
 where module_key = 'pf-antecedentes'
   and (
     service_name is distinct from 'antecedentes-criminais-pf'
     or payload_json ->> 'api_type' is distinct from 'antecedentes-criminais-pf'
   );
