alter table public.api_modules enable row level security;
alter table public.wallet_transactions enable row level security;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
    and exists (
      select 1
      from public.users as u
      where u.auth_user_id = auth.uid()
        and u.role = 'admin'
        and u.status = 'active'
    );
$$;

revoke all on table public.api_modules, public.wallet_transactions from public, anon, authenticated;
grant select on table public.api_modules, public.wallet_transactions to authenticated;

drop policy if exists admin_read_api_modules on public.api_modules;
create policy admin_read_api_modules on public.api_modules
  for select to authenticated using (public.is_admin());

drop policy if exists admin_read_wallet_transactions on public.wallet_transactions;
create policy admin_read_wallet_transactions on public.wallet_transactions
  for select to authenticated using (public.is_admin());

revoke execute on function public.rate_limit_check(text, text, integer) from public, anon, authenticated;
revoke execute on function public.wallet_credit(uuid, integer, text, text, jsonb, text) from public, anon, authenticated;
revoke execute on function public.wallet_debit(uuid, integer, text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.link_telegram_account(text, uuid, text) from public, anon, authenticated;

grant execute on function public.rate_limit_check(text, text, integer) to service_role;
grant execute on function public.wallet_credit(uuid, integer, text, text, jsonb, text) to service_role;
grant execute on function public.wallet_debit(uuid, integer, text, text, jsonb) to service_role;
grant execute on function public.link_telegram_account(text, uuid, text) to service_role;

create or replace function public.wallet_credit_for_payment(
  p_payment_id uuid,
  p_user_id uuid,
  p_amount_cents integer,
  p_reference text,
  p_description text,
  p_metadata jsonb default '{}'::jsonb
)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_status text;
begin
  select user_id, status into v_user_id, v_status
  from public.payments
  where id = p_payment_id
  for update;

  if not found or v_user_id is distinct from p_user_id or v_status <> 'paid' then
    raise exception 'pagamento não está confirmado para creditar a carteira';
  end if;

  return public.wallet_credit(
    p_user_id,
    p_amount_cents,
    p_reference,
    p_description,
    p_metadata,
    'credit'
  );
end;
$$;

revoke execute on function public.wallet_credit_for_payment(uuid, uuid, integer, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.wallet_credit_for_payment(uuid, uuid, integer, text, text, jsonb) to service_role;

create or replace function public.rate_limit_check(p_scope text, p_identity text, p_limit integer)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_bucket text;
  v_id text;
  v_count integer;
begin
  if p_scope is null or length(p_scope) > 64
     or p_identity is null or length(p_identity) > 256
     or p_limit is null or p_limit <= 0 then
    raise exception 'parâmetros de limite inválidos';
  end if;

  with expired as (
    select id
    from public.rate_limits
    where expires_at < now()
    order by expires_at
    limit 100
    for update skip locked
  )
  delete from public.rate_limits as limits
  using expired
  where limits.id = expired.id;

  v_bucket := to_char(now() at time zone 'UTC', 'YYYYMMDDHH24MI');
  v_id := p_scope || ':' || p_identity || ':' || v_bucket;

  insert into public.rate_limits as rl (id, scope, identity, count, expires_at)
  values (v_id, p_scope, p_identity, 1, now() + interval '2 minutes')
  on conflict (id) do update
    set count = rl.count + 1,
        scope = excluded.scope,
        identity = excluded.identity,
        expires_at = now() + interval '2 minutes'
  returning rl.count into v_count;

  return v_count <= p_limit;
end;
$$;
