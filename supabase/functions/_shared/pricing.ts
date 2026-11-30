import { config } from './env.ts';
import {
  activeModules,
  isCompleteModule,
  isPublicModule,
  publicQueryFor,
} from './modules.ts';
import type { Store } from './types.ts';

function configuredPrice(name: string, fallback: number): number {
  const parsed = Number.parseInt(envPrice(name, fallback), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function envPrice(name: string, fallback: number): string {
  const host = globalThis as typeof globalThis & {
    Deno?: { env: { get(key: string): string | undefined } };
    process?: { env?: Record<string, string | undefined> };
  };
  return host.Deno?.env?.get(`PRICE_${name}_CENTS`) ?? host.process?.env?.[`PRICE_${name}_CENTS`] ?? String(fallback);
}

export const WELCOME_BONUS_CENTS = (() => {
  const host = globalThis as typeof globalThis & {
    Deno?: { env: { get(key: string): string | undefined } };
    process?: { env?: Record<string, string | undefined> };
  };
  const raw = host.Deno?.env?.get('WELCOME_BONUS_CENTS') ?? host.process?.env?.['WELCOME_BONUS_CENTS'] ?? '150';
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 150;
})();

export type QueryMode = 'basic' | 'full';

const FALLBACK_PRICES: Record<string, number> = {
  'PF:cpf:basic': configuredPrice('CPF', 60),
  'PF:cpf:full': configuredPrice('CPF', 60),
  'EMPRESA:cnpj:basic': configuredPrice('CNPJ', 25),
  'EMPRESA:cnpj:full': configuredPrice('CNPJ', 25),
  'VEICULO:placa:basic': configuredPrice('FULL', 300),
  'VEICULO:placa:full': configuredPrice('FULL', 300),
  'DOCUMENTO:cpf_cnpj:basic': configuredPrice('PROTESTOS', 60),
  'DOCUMENTO:cpf_cnpj:full': configuredPrice('PROTESTOS', 60),
};

const MODULE_FALLBACK_PRICES: Record<string, number> = {
  'credito-completo-pf-cadastro-positivo': configuredPrice('CREDITO', 300),
};

export type QueryProviderName = 'cpfcnpj';

export interface ResolvedPrice {
  moduleKey: string;
  endpoint: string;
  serviceName: string;
  datasetKey: string;
  provider: QueryProviderName;
  costCents: number;
  priceCents: number;
  source: 'catalog' | 'fallback';
}

export function fallbackPriceFor(entity: string, keyType: string, mode: QueryMode = 'basic'): number {
  return FALLBACK_PRICES[`${entity}:${keyType}:${mode}`] ?? FALLBACK_PRICES[`${entity}:${keyType}:basic`] ?? 60;
}

export async function resolvePrice(
  store: Store,
  entity: string,
  keyType: string,
  mode: QueryMode = 'basic',
  preferredModuleKey?: string,
): Promise<ResolvedPrice> {
  const publicQuery = publicQueryFor(entity, keyType, mode, preferredModuleKey);
  if (!publicQuery) {
    throw new Error('Consulta não disponível');
  }
  const canonicalKey = publicQuery.moduleKey;
  const queryMode = publicQuery.mode;
  const endpoint = `/${publicQuery.packageId}`;
  const provider: QueryProviderName = 'cpfcnpj';
  const serviceName = String(publicQuery.packageId);
  const datasetKey = '';
  const rows = await store.select('api_modules', { limit: 500 });
  const completeRows = rows.filter(isCompleteModule);
  const row = completeRows.find((item) => String(item.module_key ?? '') === canonicalKey);
  if (rows.length > 0 && !row) {
    throw new Error(`Módulo ${canonicalKey} não existe no catálogo`);
  }
  if (row && !isPublicModule(row)) {
    throw new Error(`Módulo ${canonicalKey} não está ativo`);
  }
  const moduleKey = canonicalKey;
  const costCents = Math.max(0, Number.parseInt(String(row?.cost_cents ?? 0), 10) || 0);
  const fallback = MODULE_FALLBACK_PRICES[moduleKey] ?? fallbackPriceFor(entity, keyType, queryMode);

  if (costCents > 0) {
    const withMargin = Math.ceil((costCents * config.pricingMultiplier) / 10) * 10;
    return {
      moduleKey,
      endpoint,
      serviceName,
      datasetKey,
      provider,
      costCents,
      priceCents: Math.max(10, withMargin),
      source: 'catalog',
    };
  }

  return {
    moduleKey,
    endpoint,
    serviceName,
    datasetKey,
    provider,
    costCents: 0,
    priceCents: fallback,
    source: 'fallback',
  };
}

export function assertSafeMargin(price: ResolvedPrice): void {
  if (price.costCents > 0 && price.priceCents <= price.costCents) {
    throw new Error(`Preço ${price.priceCents} abaixo do custo ${price.costCents}; consulta bloqueada`);
  }
}

export function formatMoney(cents: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
}

export async function priceTable(store: Store): Promise<string> {
  const modules = await activeModules(store);
  const lines = ['Tabela de preços (descontados do seu saldo):'];
  for (const module of modules) {
    const price = await resolvePrice(store, module.entity, module.keyType, module.mode, module.moduleKey);
    lines.push(`${module.label}: ${formatMoney(price.priceCents)}`);
  }
  lines.push('', 'Consultas em cache não cobram saldo.');
  return lines.join('\n');
}
