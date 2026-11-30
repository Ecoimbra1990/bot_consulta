import {
  activeModules,
  isCompleteModule,
  isPublicModule,
  publicQueryFor,
} from './modules.ts';
import type { Store } from './types.ts';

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

const MODULE_FALLBACK_PRICES: Record<string, number> = {
  'cpf-lookalike': 70,
  'cpf-f': 225,
  'cpf-h': 60,
  'cpf-programas-sociais': 50,
  'cpf-cns': 60,
  'cpf-cnh': 120,
  'cnpj-c': 90,
  'bin-nacional-completa': 490,
  'leilao-plus': 3290,
  'protestos-cartorio-nacional': 750,
  'credito-completo-pf-cadastro-positivo': 1990,
};

export type QueryProviderName = 'cpfcnpj' | 'apibrasil';

export interface ResolvedPrice {
  moduleKey: string;
  moduleLabel: string;
  endpoint: string;
  serviceName: string;
  datasetKey: string;
  provider: QueryProviderName;
  costCents: number;
  priceCents: number;
  source: 'catalog' | 'fallback';
}

export function fallbackPriceFor(entity: string, keyType: string, mode: QueryMode = 'basic'): number {
  const definition = publicQueryFor(entity, keyType, mode);
  return definition ? MODULE_FALLBACK_PRICES[definition.moduleKey] ?? 60 : 60;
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
  const endpoint = publicQuery.endpoint;
  const provider: QueryProviderName = publicQuery.provider;
  const serviceName = publicQuery.serviceName;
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
  const defaultProviderCost = provider === 'apibrasil' ? publicQuery.defaultCostCents : 0;
  const costCents = Math.max(0, Number.parseInt(String(row?.cost_cents ?? defaultProviderCost), 10) || 0);

  if (costCents > 0) {
    const marginPercent = Number(row?.margin_percent ?? publicQuery.defaultMarginPercent);
    if (!Number.isFinite(marginPercent) || marginPercent <= 0 || marginPercent >= 100) {
      throw new Error(`Margem de lucro inválida para o módulo ${moduleKey}`);
    }
    const marginBasisPoints = Math.round(marginPercent * 100);
    const priceCents = Math.round((costCents * 10_000) / (10_000 - marginBasisPoints));
    return {
      moduleKey,
      moduleLabel: String(row?.label ?? publicQuery.label),
      endpoint,
      serviceName,
      datasetKey,
      provider,
      costCents,
      priceCents: Math.max(costCents + 1, priceCents),
      source: 'catalog',
    };
  }

  const fallback = MODULE_FALLBACK_PRICES[moduleKey] ?? fallbackPriceFor(entity, keyType, queryMode);
  return {
    moduleKey,
    moduleLabel: String(row?.label ?? publicQuery.label),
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

export function packagePaymentSummary(priceCents: number, creditCents: number): string {
  const bonusCents = creditCents - priceCents;
  const bonus = bonusCents > 0 ? ` (inclui bônus de ${formatMoney(bonusCents)})` : '';
  return `Pague ${formatMoney(priceCents)} e receba ${formatMoney(creditCents)}${bonus}`;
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
