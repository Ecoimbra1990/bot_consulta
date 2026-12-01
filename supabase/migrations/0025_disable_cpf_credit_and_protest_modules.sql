update public.api_modules
   set active = false,
       updated_at = now()
 where module_key in (
   'credito-completo-pf-cadastro-positivo',
   'protestos-cartorio-nacional'
 )
   and active is distinct from false;