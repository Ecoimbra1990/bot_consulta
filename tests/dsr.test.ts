import { describe, expect, it } from 'vitest';
import { encryptText } from '../supabase/functions/_shared/crypto.ts';
import { acceptConsent, exportUserData, hasConsent, purgeExpiredRaw, requestDeletion, resolveDeletion } from '../supabase/functions/_shared/dsr.ts';
import { getRuntimeSettings } from '../supabase/functions/_shared/settings.ts';
import { MemoryStore } from './helpers/memory-store.ts';

describe('LGPD / DSR', () => {
  it('registra consentimento e bloqueia usuário sem consentimento vigente', async () => {
    const store = new MemoryStore();
    await store.insert('users', { id: 'u1', status: 'active', consent_version: null });
    expect(await hasConsent(store, await store.selectById('users', 'u1'))).toBe(false);
    await acceptConsent(store, 'u1');
    expect(await hasConsent(store, await store.selectById('users', 'u1'))).toBe(true);
  });

  it('exporta dados descriptografando resultados', async () => {
    const store = new MemoryStore();
    await store.insert('users', { id: 'u1', telegram_id: 123, password_hash: 'legacy-hash', status: 'active' });
    await store.insert('user_telegram_accounts', { telegram_id: '123', user_id: 'u1' });
    await store.insert('bot_sessions', {
      id: '123:123',
      telegram_id: 123,
      state: 'module_input',
      data: { inputs_encrypted: await encryptText(JSON.stringify({ cpf: '52998224725' })) },
    });
    const query = await store.insert('queries', { user_id: 'u1', entity: 'PF', key_type: 'cpf' });
    await store.upsert('query_results', {
      query_id: query.id,
      raw_encrypted: await encryptText(JSON.stringify({ nome: 'PESSOA EXEMPLO' })),
    }, 'query_id');
    const exported = await exportUserData(store, 'u1');
    expect(exported.user).not.toHaveProperty('password_hash');
    expect(exported.queries[0].raw).toEqual({ nome: 'PESSOA EXEMPLO' });
    expect(exported.telegram_sessions[0].data).toEqual({ inputs: { cpf: '52998224725' } });
  });

  it('purga resultados brutos expirados', async () => {
    const store = new MemoryStore();
    await store.upsert('query_results', { query_id: 'q1', fetched_at: new Date(Date.now() - 10 * 86_400_000).toISOString() }, 'query_id');
    await store.upsert('query_results', { query_id: 'q2', fetched_at: new Date().toISOString() }, 'query_id');
    expect(await purgeExpiredRaw(store, 1)).toBe(1);
    expect(await store.count('query_results')).toBe(1);
  });

  it('anonymiza usuário ao aprovar exclusão', async () => {
    const store = new MemoryStore();
    const user = await store.insert('users', {
      id: 'u1',
      telegram_id: 123,
      auth_user_id: 'auth-u1',
      name: 'Joao',
      email: 'joao@example.local',
      status: 'active',
    });
    await store.insert('bot_sessions', { id: 's1', telegram_id: 123 });
    await store.insert('bot_sessions', { id: 's2', telegram_id: 456 });
    await store.insert('user_telegram_accounts', { telegram_id: '123', user_id: 'u1' });
    await store.insert('user_telegram_accounts', { telegram_id: '456', user_id: 'u1' });
    const query = await store.insert('queries', {
      user_id: 'u1',
      key_hash: 'private-hash',
      key_masked: '529******25',
    });
    await store.upsert('query_results', { query_id: query.id, normalized_json: { nome: 'Joao' } }, 'query_id');
    await store.upsert('query_cache', { key_hash: 'private-hash', normalized_json: { nome: 'Joao' } }, 'key_hash');
    const payment = await store.insert('payments', {
      user_id: 'u1',
      telegram_chat_id: 123,
      qr_code: 'pix',
      payload_json: { payer: 'Joao' },
    });
    const audit = await store.insert('audit_logs', {
      actor_user_id: 'u1',
      target_id: 'u1',
      metadata_json: { email: 'joao@example.local', changes: { cpf: '52998224725', role: 'user' } },
    });
    const request = await requestDeletion(store, String(user.id));
    const settings = await getRuntimeSettings(store);
    let deletedAuthUserId = '';
    const resolved = await resolveDeletion(store, {
      requestId: String(request.id),
      actorUserId: 'admin',
      approve: true,
      deleteAuthUser: async (authUserId) => {
        deletedAuthUserId = authUserId;
      },
    });
    expect(resolved.status).toBe('done');
    expect(deletedAuthUserId).toBe('auth-u1');
    const updated = await store.selectById('users', String(user.id));
    expect(updated?.status).toBe('blocked');
    expect(updated?.name).toBeNull();
    expect(updated?.email).toBeNull();
    expect(updated?.anonymized_at).toBeTruthy();
    expect(await store.count('user_telegram_accounts')).toBe(0);
    expect(await store.count('bot_sessions')).toBe(0);
    expect(await store.count('query_results')).toBe(0);
    expect(await store.count('query_cache')).toBe(0);
    expect(await store.selectById('queries', String(query.id))).toMatchObject({
      user_id: null,
      key_hash: `deleted:${query.id}`,
      key_masked: '***',
    });
    expect(await store.selectById('payments', String(payment.id))).toMatchObject({
      user_id: null,
      telegram_chat_id: null,
      qr_code: null,
      payload_json: {},
    });
    expect(await store.selectById('audit_logs', String(audit.id))).toMatchObject({
      actor_user_id: null,
      target_id: 'anonymized-user',
      metadata_json: { changes: { role: 'user' } },
    });
    expect(settings.consent_version).toBeTruthy();
  });
});
