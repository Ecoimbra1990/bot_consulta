import { describe, expect, it } from 'vitest';
import { ensureBootstrapAdminProfile } from '../supabase/functions/_shared/admin.ts';
import { MemoryStore } from './helpers/memory-store.ts';

describe('provisionamento do administrador inicial', () => {
  it('cria perfil ativo somente para o e-mail administrativo permitido', async () => {
    const store = new MemoryStore();
    const identity = { id: 'auth-admin', email: 'ADMIN@example.com', app_metadata: { role: 'admin' } };

    const denied = await ensureBootstrapAdminProfile(store, identity, 'other@example.com');
    expect(denied).toBeNull();
    expect(await store.count('users')).toBe(0);

    const profile = await ensureBootstrapAdminProfile(store, identity, 'admin@example.com');
    expect(profile).toMatchObject({
      email: 'admin@example.com',
      auth_user_id: 'auth-admin',
      role: 'admin',
      status: 'active',
    });
  });

  it('vincula o usuário legado pelo e-mail sem reativar contas bloqueadas ou sobrescrever outro Auth ID', async () => {
    const store = new MemoryStore();
    const legacy = await store.insert('users', { email: 'admin@example.com', status: 'pending', role: 'user' });
    const linked = await ensureBootstrapAdminProfile(
      store,
      { id: 'auth-admin', email: 'admin@example.com', app_metadata: { role: 'admin' } },
      'admin@example.com',
    );
    expect(linked).toMatchObject({ id: legacy.id, auth_user_id: 'auth-admin', role: 'admin', status: 'active' });

    const blockedStore = new MemoryStore();
    await blockedStore.insert('users', { email: 'admin@example.com', status: 'blocked', role: 'user' });
    expect(await ensureBootstrapAdminProfile(
      blockedStore,
      { id: 'auth-admin', email: 'admin@example.com', app_metadata: { role: 'admin' } },
      'admin@example.com',
    )).toBeNull();
  });
});
