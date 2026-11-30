import { config } from './env.ts';
import { CPF_CNPJ_QUERY_DEFINITIONS } from './modules.ts';
import { CpfCnpjAdapter } from './provider.ts';
import type { Store } from './types.ts';

export interface CatalogSyncResult {
  modules: number;
  skipped: number;
  balances: Record<string, number>;
  alerts: string[];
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

  for (const definition of CPF_CNPJ_QUERY_DEFINITIONS) {
    if (!rows.has(definition.moduleKey)) {
      skipped += 1;
      alerts.push(`Módulo ${definition.moduleKey} não existe no catálogo local`);
      continue;
    }
    try {
      const balance = await provider.packageBalance(definition.packageId!);
      balances[String(definition.packageId)] = balance;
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
    alerts,
  };
}
