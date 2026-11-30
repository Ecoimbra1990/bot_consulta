import { afterEach, describe, expect, it, vi } from 'vitest';
import { CPF_CNPJ_QUERY_DEFINITIONS, normalizeModuleInput } from '../supabase/functions/_shared/modules.ts';
import { MemoryStore } from './helpers/memory-store.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('atualização de saldo de pacotes CPF.CNPJ API', () => {
  it('consulta o saldo de cada pacote e atualiza o catálogo local', async () => {
    vi.stubEnv('CPF_CNPJ_API_TOKEN', 'cpfcnpj_test_token');
    const fetchMock = vi.fn(async (input: string) => {
      const packageId = Number(new URL(input).pathname.split('/').at(-1));
      return new Response(JSON.stringify({ status: 1, pacote: { id: packageId, nome: `Pacote ${packageId}`, saldo: packageId * 2 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { syncApiCatalog } = await import('../supabase/functions/_shared/catalog.ts');
    const store = new MemoryStore();
    for (const definition of CPF_CNPJ_QUERY_DEFINITIONS) {
      await store.insert('api_modules', normalizeModuleInput({ module_key: definition.moduleKey, cost_cents: 0 }));
    }

    const result = await syncApiCatalog(store);

    expect(result.modules).toBe(11);
    expect(result.skipped).toBe(0);
    expect(result.alerts).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(11);
    expect(fetchMock.mock.calls.map(([url]) => String(url)).sort()).toEqual(
      CPF_CNPJ_QUERY_DEFINITIONS
        .map((definition) => `https://api.cpfcnpj.com.br/cpfcnpj_test_token/saldo/${definition.packageId}`)
        .sort(),
    );
    const modules = await store.select('api_modules');
    expect(modules.find((row) => row.module_key === 'cpf-h')?.provider_balance).toBe(28);
  });

  it('não tenta chamadas externas sem token', async () => {
    const { syncApiCatalog } = await import('../supabase/functions/_shared/catalog.ts');
    await expect(syncApiCatalog(new MemoryStore())).rejects.toThrow('CPF_CNPJ_API_TOKEN não configurado');
  });
});
