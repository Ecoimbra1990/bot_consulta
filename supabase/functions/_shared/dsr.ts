import { logAction } from './audit.ts';
import { decryptText } from './crypto.ts';
import { getRuntimeSettings } from './settings.ts';
import type { QueryOptions, Row, Store } from './types.ts';

async function selectAll(store: Store, table: string, filters: Pick<QueryOptions, 'eq' | 'in'> = {}): Promise<Row[]> {
  const pageSize = 500;
  const rows: Row[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const page = await store.select(table, { ...filters, limit: pageSize, offset });
    rows.push(...page);
    if (page.length < pageSize) {
      return rows;
    }
  }
}

const personalAuditKeys = new Set([
  'email',
  'name',
  'username',
  'telegram_id',
  'phone',
  'cpf',
  'cnpj',
  'document',
  'document_number',
  'key_value',
]);

function anonymizeAuditMetadata(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(anonymizeAuditMetadata);
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !personalAuditKeys.has(key.toLowerCase()))
        .map(([key, item]) => [key, anonymizeAuditMetadata(item)]),
    );
  }
  return value;
}

export async function hasConsent(store: Store, user: Row | null): Promise<boolean> {
  if (!user || user.status === 'blocked') {
    return false;
  }
  const settings = await getRuntimeSettings(store);
  return user.consent_version === settings.consent_version;
}

export async function acceptConsent(store: Store, userId: string): Promise<void> {
  const settings = await getRuntimeSettings(store);
  const now = new Date().toISOString();
  await store.update('users', userId, {
    consent_version: settings.consent_version,
    consent_at: now,
    legal_basis: 'contract',
  });
  await logAction(store, {
    actorUserId: userId,
    action: 'consent.accepted',
    targetType: 'user',
    targetId: userId,
    metadata: { version: settings.consent_version, legal_basis: 'contract' },
  });
}

export async function exportUserData(store: Store, userId: string): Promise<Row> {
  const user = await store.selectById('users', userId);
  if (!user) {
    throw new Error('Usuário não encontrado');
  }
  const exportedUser = { ...user };
  delete exportedUser.password_hash;
  delete exportedUser.auth_user_id;
  const telegramAccounts = await selectAll(store, 'user_telegram_accounts', { eq: { user_id: userId } });
  const telegramIds = new Set(
    telegramAccounts
      .map((account) => Number(account.telegram_id))
      .filter((id) => Number.isSafeInteger(id)),
  );
  if (user.telegram_id !== null && user.telegram_id !== undefined) {
    const telegramId = Number(user.telegram_id);
    if (Number.isSafeInteger(telegramId)) {
      telegramIds.add(telegramId);
    }
  }
  const sessions = telegramIds.size > 0
    ? await selectAll(store, 'bot_sessions', { in: { column: 'telegram_id', values: [...telegramIds] } })
    : [];
  const telegramSessions: Row[] = [];
  for (const session of sessions) {
    const data = session.data && typeof session.data === 'object' ? { ...session.data } : {};
    if (typeof data.inputs_encrypted === 'string') {
      const text = await decryptText(data.inputs_encrypted);
      if (!text) {
        throw new Error(`Não foi possível descriptografar a sessão do Telegram ${session.telegram_id}`);
      }
      try {
        data.inputs = JSON.parse(text) as Row;
      } catch {
        throw new Error(`A sessão do Telegram ${session.telegram_id} está corrompida e não pôde ser exportada`);
      }
      delete data.inputs_encrypted;
    }
    telegramSessions.push({ ...session, data });
  }
  const queries = await selectAll(store, 'queries', { eq: { user_id: userId } });
  const resultByQueryId = new Map<string, Row>();
  const cacheByKeyHash = new Map<string, Row>();
  for (let offset = 0; offset < queries.length; offset += 100) {
    const page = queries.slice(offset, offset + 100);
    const [results, cached] = await Promise.all([
      selectAll(store, 'query_results', { in: { column: 'query_id', values: page.map((query) => query.id) } }),
      selectAll(store, 'query_cache', { in: { column: 'key_hash', values: page.map((query) => query.key_hash) } }),
    ]);
    for (const result of results) {
      resultByQueryId.set(String(result.query_id), result);
    }
    for (const item of cached) {
      cacheByKeyHash.set(String(item.key_hash), item);
    }
  }
  const details: Row[] = [];
  for (const query of queries) {
    const result = resultByQueryId.get(String(query.id)) ?? cacheByKeyHash.get(String(query.key_hash)) ?? null;
    const exportedQuery = { ...query };
    delete exportedQuery.key_hash;
    const exportedResult = result ? { ...result } : null;
    if (exportedResult) {
      delete exportedResult.raw_encrypted;
    }
    let raw: Row | null = null;
    if (result?.raw_encrypted) {
      const text = await decryptText(result.raw_encrypted);
      if (!text) {
        throw new Error(`Não foi possível descriptografar o resultado da consulta ${query.id}`);
      }
      try {
        raw = JSON.parse(text) as Row;
      } catch {
        throw new Error(`O resultado da consulta ${query.id} está corrompido e não pôde ser exportado`);
      }
    }
    details.push({ query: exportedQuery, result: exportedResult, raw });
  }
  const [actorAudit, targetAudit] = await Promise.all([
    selectAll(store, 'audit_logs', { eq: { actor_user_id: userId } }),
    selectAll(store, 'audit_logs', { eq: { target_id: userId } }),
  ]);
  const auditById = new Map(
    [...actorAudit, ...targetAudit].map((entry) => [String(entry.id), entry] as const),
  );
  return {
    user: exportedUser,
    telegram_accounts: telegramAccounts,
    telegram_sessions: telegramSessions,
    wallet_transactions: await selectAll(store, 'wallet_transactions', { eq: { user_id: userId } }),
    subscriptions: await selectAll(store, 'subscriptions', { eq: { user_id: userId } }),
    payments: await selectAll(store, 'payments', { eq: { user_id: userId } }),
    queries: details,
    dsr_requests: await selectAll(store, 'dsr_requests', { eq: { user_id: userId } }),
    audit: [...auditById.values()],
  };
}

export async function requestDeletion(store: Store, userId: string): Promise<Row> {
  const request = await store.insert('dsr_requests', {
    user_id: userId,
    status: 'pending',
    created_at: new Date().toISOString(),
  });
  await logAction(store, {
    actorUserId: userId,
    action: 'dsr.deletion_requested',
    targetType: 'dsr_request',
    targetId: request.id,
    metadata: {},
  });
  return request;
}

export async function listPendingRequests(store: Store): Promise<Row[]> {
  return store.select('dsr_requests', { eq: { status: 'pending' }, limit: 100 });
}

export async function resolveDeletion(
  store: Store,
  input: {
    requestId: string;
    actorUserId: string;
    approve: boolean;
    deleteAuthUser: (authUserId: string) => Promise<void>;
  },
): Promise<Row> {
  const request = await store.selectById('dsr_requests', input.requestId);
  if (!request) {
    throw new Error('Solicitação não encontrada');
  }
  if (request.status !== 'pending') {
    throw new Error('Solicitação já resolvida');
  }
  let status = 'rejected';
  if (input.approve) {
    const userId = String(request.user_id ?? '');
    const user = await store.selectById('users', userId);
    if (user) {
      await store.update('users', userId, { status: 'blocked' });
      if (user.auth_user_id) {
        await input.deleteAuthUser(String(user.auth_user_id));
      }
    }
    const linkedAccounts = user
      ? await selectAll(store, 'user_telegram_accounts', { eq: { user_id: userId } })
      : [];
    const telegramIds = new Set<string>(linkedAccounts.map((account) => String(account.telegram_id)));
    if (user?.telegram_id !== null && user?.telegram_id !== undefined) {
      telegramIds.add(String(user.telegram_id));
    }
    for (const telegramId of telegramIds) {
      const numericTelegramId = Number(telegramId);
      await store.removeWhere('bot_sessions', 'telegram_id', telegramId);
      if (Number.isSafeInteger(numericTelegramId)) {
        await store.removeWhere('bot_sessions', 'telegram_id', numericTelegramId);
      }
      await store.remove('user_telegram_accounts', telegramId, 'telegram_id');
    }
    const queries = user ? await selectAll(store, 'queries', { eq: { user_id: userId } }) : [];
    for (const query of queries) {
      await store.remove('query_cache', String(query.key_hash), 'key_hash');
      await store.remove('query_results', query.id, 'query_id');
      await store.update('queries', query.id, {
        user_id: null,
        key_hash: `deleted:${query.id}`,
        key_masked: '***',
        error: null,
      });
    }
    const payments = user ? await selectAll(store, 'payments', { eq: { user_id: userId } }) : [];
    for (const payment of payments) {
      await store.update('payments', String(payment.id), {
        user_id: null,
        telegram_chat_id: null,
        qr_code: null,
        qr_code_base64: null,
        checkout_url: null,
        payload_json: {},
        error: null,
      });
    }
    const [actorAudit, targetAudit] = await Promise.all([
      selectAll(store, 'audit_logs', { eq: { actor_user_id: userId } }),
      selectAll(store, 'audit_logs', { eq: { target_id: userId } }),
    ]);
    const auditById = new Map(
      [...actorAudit, ...targetAudit].map((entry) => [String(entry.id), entry] as const),
    );
    for (const audit of auditById.values()) {
      await store.update('audit_logs', String(audit.id), {
        actor_user_id: String(audit.actor_user_id) === userId ? null : audit.actor_user_id,
        target_id: String(audit.target_id) === userId ? 'anonymized-user' : audit.target_id,
        metadata_json: anonymizeAuditMetadata(audit.metadata_json ?? {}),
      });
    }
    if (user) {
      await store.update('users', userId, {
        name: null,
        username: null,
        telegram_id: null,
        email: null,
        password_hash: null,
        auth_user_id: null,
        consent_version: null,
        status: 'blocked',
        anonymized_at: new Date().toISOString(),
      });
    }
    status = 'done';
  }
  const updated = await store.update('dsr_requests', input.requestId, {
    status,
    resolved_at: new Date().toISOString(),
    resolved_by: input.actorUserId,
  });
  await logAction(store, {
    actorUserId: input.actorUserId,
    action: 'dsr.deletion_resolved',
    targetType: 'dsr_request',
    targetId: input.requestId,
    metadata: { status },
  });
  return updated ?? { id: input.requestId, status };
}

export async function purgeExpiredRaw(store: Store, days?: number): Promise<number> {
  const settings = await getRuntimeSettings(store);
  const retentionDays = days ?? settings.raw_retention_days;
  const cutoff = Date.now() - retentionDays * 86_400_000;
  let count = 0;
  const results = await store.select('query_results', { order: { column: 'fetched_at', ascending: true }, limit: 5000 });
  for (const result of results) {
    const fetchedAt = result.fetched_at ? new Date(result.fetched_at).getTime() : Number.NaN;
    if (Number.isFinite(fetchedAt) && fetchedAt < cutoff) {
      await store.remove('query_results', result.query_id, 'query_id');
      count += 1;
    }
  }
  const cached = await store.select('query_cache', { order: { column: 'expires_at', ascending: true }, limit: 5000 });
  for (const item of cached) {
    const expiresAt = item.expires_at ? new Date(item.expires_at).getTime() : Number.NaN;
    if (Number.isFinite(expiresAt) && expiresAt < Date.now()) {
      await store.remove('query_cache', item.key_hash, 'key_hash');
      count += 1;
    }
  }
  return count;
}
