import { afterEach, describe, expect, it } from 'vitest';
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
});
