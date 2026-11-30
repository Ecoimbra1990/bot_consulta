begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(8);

insert into public.users (legacy_id, telegram_id, username, name)
values ('rls-test-user', 999999999, 'rls_test', 'RLS Test')
on conflict do nothing;

grant select on public.users to anon;
revoke all on public.query_cache from public;

set role anon;
select is((select count(*)::integer from public.users), 0, 'anon sees no users');
reset role;

set role authenticated;
select throws_ok($$select 1 from public.query_cache$$, '42501', null, 'authenticated cannot read query_cache');
select is((select count(*)::integer from public.api_modules), 0, 'non-admin cannot read API module configuration');
select is((select count(*)::integer from public.wallet_transactions), 0, 'non-admin cannot read wallet transactions');
select is(public.is_admin(), false, 'non-admin jwt is not admin');
select throws_ok($$select public.rate_limit_check('query', 'other-user', 1000)$$, '42501', null, 'authenticated cannot invoke privileged rate limiter');
select throws_ok($$select public.wallet_credit(gen_random_uuid(), 100, 'direct-call')$$, '42501', null, 'authenticated cannot invoke wallet credit');
select throws_ok($$select public.wallet_credit_for_payment(gen_random_uuid(), gen_random_uuid(), 100, 'payment:direct', 'direct-call')$$, '42501', null, 'authenticated cannot invoke payment wallet credit');
reset role;

select * from finish();
rollback;
