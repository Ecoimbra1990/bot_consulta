import { config } from './env.ts';
import { CPF_CNPJ_QUERY_DEFINITIONS } from './modules.ts';
import { ApiBrasilAdapter, CpfCnpjAdapter } from './provider.ts';
import type { Store } from './types.ts';

export interface CatalogSyncResult {
  modules: number;
  skipped: number;
  balances: Record<string, number>;
  balanceCents: number;
  alerts: string[];
}

export interface ProviderBalancesResult {
  checkedAt: string;
  cpfcnpj: {
    balanceCents: number | null;
    packagesUpdated: number;
    packageCount: number;
    error: string | null;
  };
  apibrasil: {
    balanceCents: number | null;
    error: string | null;
  };
}

export async function syncApiCatalog(store: Store): Promise<CatalogSyncResult> {
  if (!config.cpfCnpj.token) {
    throw new Error('CPF_CNPJ_API_TOKEN não configurado');
  }
  const provider = new CpfCnpjAdapter();
  const rows = new Map(
    (await store.select('api_modules', { limit: 500 }))
      .map((row) => [String(row.module_key), row]),
  );
  const balances: Record<string, number> = {};
  const alerts: string[] = [];
  let skipped = 0;
  let balanceCents = 0;

  for (const definition of CPF_CNPJ_QUERY_DEFINITIONS) {
    if (!rows.has(definition.moduleKey)) {
      skipped += 1;
      alerts.push(`Módulo ${definition.moduleKey} não existe no catálogo local`);
      continue;
    }
    try {
      const balance = await provider.packageBalance(definition.packageId!);
      balances[String(definition.packageId)] = balance;
      const configuredCost = Number(rows.get(definition.moduleKey)?.cost_cents);
      const costCents = Number.isSafeInteger(configuredCost) && configuredCost > 0
        ? configuredCost
        : definition.defaultCostCents;
      balanceCents += balance * costCents;
      await store.update('api_modules', definition.moduleKey, {
        provider_balance: balance,
        updated_at: new Date().toISOString(),
      }, 'module_key');
    } catch (error) {
      skipped += 1;
      alerts.push(`Pacote ${definition.packageId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return {
    modules: CPF_CNPJ_QUERY_DEFINITIONS.length - skipped,
    skipped,
    balances,
    balanceCents,
    alerts,
  };
}

export async function syncProviderBalances(store: Store): Promise<ProviderBalancesResult> {
  const [cpfCnpjResult, apiBrasilResult] = await Promise.allSettled([
    syncApiCatalog(store),
    new ApiBrasilAdapter().accountBalanceCents(),
  ]);
  const checkedAt = new Date().toISOString();
  const cpfCnpj = cpfCnpjResult.status === 'fulfilled'
    ? {
      balanceCents: Object.keys(cpfCnpjResult.value.balances).length > 0
        ? cpfCnpjResult.value.balanceCents
        : null,
      packagesUpdated: Object.keys(cpfCnpjResult.value.balances).length,
      packageCount: CPF_CNPJ_QUERY_DEFINITIONS.length,
      error: cpfCnpjResult.value.alerts.length > 0 ? cpfCnpjResult.value.alerts.join('; ') : null,
    }
    : {
      balanceCents: null,
      packagesUpdated: 0,
      packageCount: CPF_CNPJ_QUERY_DEFINITIONS.length,
      error: cpfCnpjResult.reason instanceof Error ? cpfCnpjResult.reason.message : String(cpfCnpjResult.reason),
    };
  const apiBrasil = apiBrasilResult.status === 'fulfilled'
    ? { balanceCents: apiBrasilResult.value, error: null }
    : {
      balanceCents: null,
      error: apiBrasilResult.reason instanceof Error ? apiBrasilResult.reason.message : String(apiBrasilResult.reason),
    };

  return { checkedAt, cpfcnpj: cpfCnpj, apibrasil: apiBrasil };
}
