import type { Row, Store } from './types.ts';

interface AdminIdentity {
  id: string;
  email?: string | null;
  app_metadata?: { role?: unknown } | null;
}

export async function ensureBootstrapAdminProfile(
  store: Store,
  identity: AdminIdentity,
  configuredAdminEmail: string,
): Promise<Row | null> {
  const authUserId = String(identity.id ?? '').trim();
  if (!authUserId || identity.app_metadata?.role !== 'admin') {
    return null;
  }

  const linkedUser = await store.selectOne('users', { eq: { auth_user_id: authUserId } });
  if (linkedUser) {
    return linkedUser;
  }

  const email = String(identity.email ?? '').trim().toLowerCase();
  const allowedEmail = configuredAdminEmail.trim().toLowerCase();
  if (!email || !allowedEmail || email !== allowedEmail) {
    return null;
  }

  const existingUser = await store.selectOne('users', { eq: { email } });
  if (existingUser) {
    if (existingUser.auth_user_id || existingUser.status === 'blocked') {
      return null;
    }
    return store.update('users', String(existingUser.id), {
      auth_user_id: authUserId,
      role: 'admin',
      status: 'active',
    });
  }

  try {
    return await store.insert('users', {
      email,
      auth_user_id: authUserId,
      role: 'admin',
      status: 'active',
    });
  } catch (error) {
    const concurrentUser = await store.selectOne('users', { eq: { auth_user_id: authUserId } });
    if (concurrentUser) {
      return concurrentUser;
    }
    throw error;
  }
}
