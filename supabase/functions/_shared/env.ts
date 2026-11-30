interface EnvLike {
  get(name: string): string | undefined;
}

const host = globalThis as typeof globalThis & { Deno?: { env: EnvLike }; process?: { env?: Record<string, string | undefined> } };
const appEnv = env('APP_ENV', 'production');

export function env(name: string, fallback = ''): string {
  const fromDeno = host.Deno?.env?.get(name);
  if (fromDeno !== undefined && fromDeno !== null) {
    return fromDeno;
  }
  return host.process?.env?.[name] ?? fallback;
}

export function requireEnv(name: string): string {
  const value = env(name);
  if (!value) {
    throw new Error(`${name} não configurado`);
  }
  return value;
}

function positiveInt(value: string, fallback: number): number {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const config = {
  appEnv,
  isProduction: ['prod', 'production'].includes(appEnv.trim().toLowerCase()),
  baseUrl: env('BASE_URL', ''),
  supabaseUrl: env('SUPABASE_URL', ''),
  secretKey: env('SECRET_KEY', 'change-me'),
  encryptionKeys: env('ENCRYPTION_KEYS', ''),
  fernetKey: env('FERNET_KEY', ''),
  consentVersion: env('CONSENT_VERSION', 'v1'),
  adminTelegramId: env('ADMIN_TELEGRAM_ID', ''),
  queriesPerMinute: positiveInt(env('QUERIES_PER_MINUTE', '10'), 10),
  queryCacheTtlSeconds: positiveInt(env('QUERY_CACHE_TTL_SECONDS', '86400'), 86400),
  rawRetentionDays: positiveInt(env('RAW_RETENTION_DAYS', '90'), 90),
  telegram: {
    token: env('TELEGRAM_BOT_TOKEN'),
    webhookSecret: env('TELEGRAM_WEBHOOK_SECRET', 'change-me'),
  },
  mercadoPago: {
    accessToken: env('MERCADOPAGO_ACCESS_TOKEN'),
    webhookSecret: env('MERCADOPAGO_WEBHOOK_SECRET'),
    apiBase: env('MERCADOPAGO_API_BASE', 'https://api.mercadopago.com').replace(/\/$/, ''),
    payerEmail: env('MERCADOPAGO_PAYER_EMAIL', ''),
    notificationUrl: env('MERCADOPAGO_NOTIFICATION_URL', ''),
  },
  cpfCnpj: {
    token: env('CPF_CNPJ_API_TOKEN'),
  },
  apiBrasil: {
    token: env('APIBRASIL_TOKEN'),
  },
};

function isLocalSupabaseUrl(value: string): boolean {
  try {
    return new Set(['localhost', '127.0.0.1', '::1', 'kong', 'host.docker.internal']).has(new URL(value).hostname);
  } catch {
    return false;
  }
}

function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isValidEncryptionKeyList(value: string): boolean {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return false;
    }
    const ids = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object' || !('secret' in item) || typeof item.secret !== 'string' || !item.secret) {
        return false;
      }
      const id = 'id' in item && typeof item.id === 'string' ? item.id : 'v2';
      if (!id || ids.has(id)) {
        return false;
      }
      ids.add(id);
    }
    return true;
  } catch {
    return false;
  }
}

export type RuntimeProfile = 'full' | 'admin' | 'telegram';

export function validateRuntime(profile: RuntimeProfile = 'full'): void {
  const isLocal = isLocalSupabaseUrl(config.supabaseUrl);
  if (config.appEnv.trim().toLowerCase() === 'dev' && !isLocal) {
    throw new Error('APP_ENV=dev só pode ser usado com uma instância Supabase local');
  }
  if (!config.isProduction && isLocal) {
    return;
  }
  const missing = [
    !config.supabaseUrl ? 'SUPABASE_URL' : '',
    !isHttpsUrl(config.supabaseUrl) ? 'SUPABASE_URL HTTPS' : '',
    !env('SUPABASE_SERVICE_ROLE_KEY') ? 'SUPABASE_SERVICE_ROLE_KEY' : '',
  ].filter(Boolean);

  if (profile === 'full') {
    missing.push(
      !isHttpsUrl(config.baseUrl) ? 'BASE_URL HTTPS' : '',
      !(env('SUPABASE_ANON_KEY') || env('SUPABASE_PUBLISHABLE_KEY')) ? 'SUPABASE_ANON_KEY' : '',
      !config.telegram.token ? 'TELEGRAM_BOT_TOKEN' : '',
      !config.telegram.webhookSecret || config.telegram.webhookSecret === 'change-me' ? 'TELEGRAM_WEBHOOK_SECRET' : '',
      !config.cpfCnpj.token ? 'CPF_CNPJ_API_TOKEN' : '',
      !config.apiBrasil.token ? 'APIBRASIL_TOKEN' : '',
      !config.mercadoPago.accessToken ? 'MERCADOPAGO_ACCESS_TOKEN' : '',
      !config.mercadoPago.webhookSecret ? 'MERCADOPAGO_WEBHOOK_SECRET' : '',
      !config.mercadoPago.payerEmail ? 'MERCADOPAGO_PAYER_EMAIL' : '',
      !env('CRON_SECRET') ? 'CRON_SECRET' : '',
    );
    if (!isHttpsUrl(config.mercadoPago.apiBase) || new URL(config.mercadoPago.apiBase).hostname !== 'api.mercadopago.com') {
      missing.push('MERCADOPAGO_API_BASE HTTPS api.mercadopago.com');
    }
    if (config.mercadoPago.notificationUrl && !isHttpsUrl(config.mercadoPago.notificationUrl)) {
      missing.push('MERCADOPAGO_NOTIFICATION_URL HTTPS');
    }
  } else if (profile === 'admin') {
    missing.push(!(env('SUPABASE_ANON_KEY') || env('SUPABASE_PUBLISHABLE_KEY')) ? 'SUPABASE_ANON_KEY' : '');
  } else {
    missing.push(
      !config.telegram.token ? 'TELEGRAM_BOT_TOKEN' : '',
      !config.telegram.webhookSecret || config.telegram.webhookSecret === 'change-me' ? 'TELEGRAM_WEBHOOK_SECRET' : '',
    );
  }

  if (profile !== 'admin') {
    const hasEncryptionKey = Boolean(config.encryptionKeys || config.fernetKey);
    if (!hasEncryptionKey && config.secretKey === 'change-me') {
      missing.push('SECRET_KEY');
    }
    if (config.encryptionKeys && !isValidEncryptionKeyList(config.encryptionKeys)) {
      missing.push('ENCRYPTION_KEYS inválido');
    }
    if (!hasEncryptionKey && !config.secretKey) {
      missing.push('ENCRYPTION_KEYS, FERNET_KEY ou SECRET_KEY');
    }
  }

  const missingSettings = [...new Set(missing.filter(Boolean))];
  if (missingSettings.length > 0) {
    throw new Error(`Configuração de produção incompleta ou inválida: ${missingSettings.join(', ')}`);
  }
}
