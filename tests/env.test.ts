import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, validateRuntime } from '../supabase/functions/_shared/env.ts';

const original = {
  appEnv: config.appEnv,
  isProduction: config.isProduction,
  supabaseUrl: config.supabaseUrl,
  secretKey: config.secretKey,
  encryptionKeys: config.encryptionKeys,
  fernetKey: config.fernetKey,
  telegram: { ...config.telegram },
  mercadoPago: { ...config.mercadoPago },
  cpfCnpj: { ...config.cpfCnpj },
  apiBrasil: { ...config.apiBrasil },
};

afterEach(() => {
  vi.unstubAllEnvs();
  Object.assign(config, original);
  Object.assign(config.telegram, original.telegram);
  Object.assign(config.mercadoPago, original.mercadoPago);
  Object.assign(config.cpfCnpj, original.cpfCnpj);
  Object.assign(config.apiBrasil, original.apiBrasil);
});

describe('configuração de runtime', () => {
  it('recusa APP_ENV=dev quando Supabase é remoto', () => {
    config.supabaseUrl = 'https://project.supabase.co';

    expect(() => validateRuntime()).toThrow('APP_ENV=dev só pode ser usado com uma instância Supabase local');
  });

  it('falha explicitamente quando faltam segredos obrigatórios em produção', () => {
    config.appEnv = 'production';
    config.isProduction = true;
    config.supabaseUrl = 'https://project.supabase.co';
    config.telegram.webhookSecret = 'secure-webhook-secret';

    expect(() => validateRuntime()).toThrow(/APIBRASIL_TOKEN/);
  });

  it('valida o painel sem exigir segredos dos provedores usados pelo bot', () => {
    config.appEnv = 'production';
    config.isProduction = true;
    config.supabaseUrl = 'https://project.supabase.co';
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-key');
    vi.stubEnv('SUPABASE_ANON_KEY', 'anon-key');
    vi.stubEnv('ADMIN_EMAIL', 'admin@example.com');

    expect(() => validateRuntime('admin')).not.toThrow();
  });

  it('valida o webhook Telegram sem exigir credenciais de pagamento e provedores', () => {
    config.appEnv = 'production';
    config.isProduction = true;
    config.supabaseUrl = 'https://project.supabase.co';
    config.secretKey = 'secure-secret-key';
    config.encryptionKeys = '[{"id":"v2","secret":"test-encryption-key"}]';
    config.telegram.token = 'telegram-bot-token';
    config.telegram.webhookSecret = 'secure-webhook-secret';
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-key');

    expect(() => validateRuntime('telegram')).not.toThrow();
  });
});
