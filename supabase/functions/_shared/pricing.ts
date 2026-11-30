import { config } from './env.ts';
import {
  activeModules,
  isCompleteModule,
  isPublicModule,
  modulePreferenceRank,
  preferredProviderFor,
  publicQueryFor,
  PUBLIC_QUERY_DEFINITIONS,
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
  'TELEFONE:telefone:basic': configuredPrice('PHONE', 60),
  'TELEFONE:telefone:full': configuredPrice('PHONE', 60),
  'VEICULO:placa:basic': configuredPrice('FULL', 300),
  'VEICULO:placa:full': configuredPrice('FULL', 300),
};

const MODULE_KEYS: Record<string, string> = {
  'PF:cpf:basic': 'pf-cpf',
  'PF:cpf:full': 'pf-cpf',
  'EMPRESA:cnpj:basic': 'cnpj',
  'EMPRESA:cnpj:full': 'cnpj',
  'TELEFONE:telefone:basic': 'telefone',
  'TELEFONE:telefone:full': 'telefone',
  'VEICULO:placa:basic': 'placa-completa',
  'VEICULO:placa:full': 'placa-completa',
};

const PF_CPF_SERVICE_NAME = 'dados-cadastrais';

const DEFAULT_SERVICE_NAMES: Record<string, string> = {
  'pf-cpf': PF_CPF_SERVICE_NAME,
  cnpj: 'cnpj_dados_basicos',
  telefone: 'cpf-cnpj-pelo-telefone',
  'placa-completa': 'veicular_completa',
};

const PUBLIC_ENDPOINTS: Record<string, string> = {
  'PF:cpf': config.apiBrasil.pfPath,
  'EMPRESA:cnpj': '/datasets/cnpj_dados_basicos/queries',
  'VEICULO:placa': '/datasets/veicular_completa/queries',
  'TELEFONE:telefone': config.apiBrasil.phonePath,
};

const PUBLIC_SERVICES: Record<string, string> = {
  'PF:cpf': PF_CPF_SERVICE_NAME,
  'EMPRESA:cnpj': 'cnpj_dados_basicos',
  'VEICULO:placa': 'veicular_completa',
  'TELEFONE:telefone': 'cpf-cnpj-pelo-telefone',
};

const PUBLIC_DATASETS: Record<string, string> = {
  'EMPRESA:cnpj': 'cnpj_dados_basicos',
  'VEICULO:placa': 'veicular_completa',
};

export type QueryProviderName = 'verifica-online' | 'apibrasil';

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

export function moduleKeyFor(entity: string, keyType: string, mode: QueryMode): string {
  const publicQuery = publicQueryFor(entity, keyType, mode);
  if (publicQuery) {
    return publicQuery.moduleKey;
  }
  return MODULE_KEYS[`${entity}:${keyType}:${mode}`] ?? MODULE_KEYS[`${entity}:${keyType}:basic`] ?? `${entity}-${keyType}`;
}

export function endpointFor(entity: string, keyType: string, mode: QueryMode): string {
  const publicQuery = publicQueryFor(entity, keyType, mode);
  if (publicQuery) {
    return PUBLIC_ENDPOINTS[`${publicQuery.entity}:${publicQuery.keyType}`] ?? '';
  }
  return '';
}

function normalizeEndpoint(value: unknown): string {
  const text = String(value ?? '').trim();
  if (!text) {
    return '';
  }
  try {
    return new URL(text).pathname.replace(/\/+$/, '');
  } catch {
    return text.replace(/\/+$/, '');
  }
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
  const publicQuery = publicQueryFor(entity, keyType, mode);
  if (!publicQuery) {
    throw new Error('Consulta não disponível');
  }
  const canonicalKey = publicQuery.moduleKey;
  const queryMode = publicQuery.mode;
  const endpoint = endpointFor(entity, keyType, queryMode);
  const pair = `${publicQuery.entity}:${publicQuery.keyType}`;
  const provider = (preferredProviderFor(entity, keyType) || 'apibrasil') as QueryProviderName;
  const serviceName = PUBLIC_SERVICES[pair] ?? DEFAULT_SERVICE_NAMES[canonicalKey] ?? '';
  const datasetKey = PUBLIC_DATASETS[pair] ?? '';
  const rows = await store.select('api_modules', { limit: 500 });
  const completeRows = rows.filter(isCompleteModule);
  if (rows.length > 0 && completeRows.length === 0) {
    throw new Error(`Nenhum módulo completo e sem máscara disponível para ${entity}:${keyType}`);
  }
  const candidates = completeRows.length > 0 ? completeRows : rows;
  const wantedEndpoint = normalizeEndpoint(endpoint);
  const row = preferredModuleKey
    ? rows.find((item) => String(item.module_key ?? '') === preferredModuleKey)
    : candidates.find((item) => String(item.module_key ?? '') === canonicalKey)
      ?? candidates.find((item) => normalizeEndpoint(item.endpoint) === wantedEndpoint && wantedEndpoint !== '')
      ?? candidates
        .filter((item) => String(item.entity ?? entity).toUpperCase() === entity.toUpperCase()
          && String(item.key_type ?? keyType).toLowerCase() === keyType.toLowerCase())
        .sort((left, right) => modulePreferenceRank(left) - modulePreferenceRank(right))[0];
  if (preferredModuleKey && row && !isPublicModule(row)) {
    throw new Error(`Módulo ${preferredModuleKey} não fornece uma consulta completa disponível`);
  }
  const moduleKey = preferredModuleKey ?? canonicalKey;
  const costCents = Math.max(0, Number.parseInt(String(row?.cost_cents ?? 0), 10) || 0);
  const fallback = fallbackPriceFor(entity, keyType, queryMode);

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
  const requiresCatalog = price.provider === 'verifica-online'
    ? Boolean(config.verificaOnline.apiKey)
    : Boolean(config.apiBrasil.catalogUrl);
  if (requiresCatalog && price.source !== 'catalog') {
    throw new Error(`Módulo ${price.moduleKey} sem custo catalogado; consulta bloqueada`);
  }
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
  if (modules.length === 0) {
    for (const definition of PUBLIC_QUERY_DEFINITIONS) {
      const price = await resolvePrice(store, definition.entity, definition.keyType, definition.mode, definition.moduleKey);
      lines.push(`${definition.label}: ${formatMoney(price.priceCents)}`);
    }
  } else {
    for (const module of modules) {
      const price = await resolvePrice(store, module.entity, module.keyType, module.mode, module.moduleKey);
      lines.push(`${module.label}: ${formatMoney(price.priceCents)}`);
    }
  }
  lines.push('', 'Consultas em cache não cobram saldo.');
  return lines.join('\n');
}
