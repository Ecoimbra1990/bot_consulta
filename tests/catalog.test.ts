import { afterEach, describe, expect, it, vi } from 'vitest';
import { CPF_CNPJ_QUERY_DEFINITIONS, normalizeModuleInput } from '../supabase/functions/_shared/modules.ts';
import { MemoryStore } from './helpers/memory-store.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('atualização de saldo de pacotes CPF.CNPJ API', () => {
  it('agrega créditos CPF.CNPJ, mantém saldo APIBrasil em centavos e sinaliza atualização parcial', async () => {
    vi.stubEnv('CPF_CNPJ_API_TOKEN', 'cpfcnpj_test_token');
    vi.stubEnv('APIBRASIL_TOKEN', 'apibrasil_test_token');
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/balance')) {
        return new Response(JSON.stringify({ error: false, balance: '1.234,56' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const packageId = Number(url.pathname.split('/').at(-1));
      if (packageId === 3) {
        return new Response(JSON.stringify({ status: 0, erro: 'Pacote temporariamente indisponível' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ status: 1, pacote: { id: packageId, saldo: packageId * 2 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { syncProviderBalances } = await import('../supabase/functions/_shared/catalog.ts');
    const store = new MemoryStore();
    for (const definition of CPF_CNPJ_QUERY_DEFINITIONS) {
      await store.insert('api_modules', normalizeModuleInput({ module_key: definition.moduleKey, cost_cents: 0 }));
    }

    const result = await syncProviderBalances(store);
    const expectedCpfBalanceCents = CPF_CNPJ_QUERY_DEFINITIONS
      .filter((definition) => definition.packageId !== 3)
      .reduce((total, definition) => total + definition.packageId! * 2 * definition.defaultCostCents, 0);

    expect(result.cpfcnpj).toMatchObject({
      balanceCents: expectedCpfBalanceCents,
      packagesUpdated: CPF_CNPJ_QUERY_DEFINITIONS.length - 1,
      packageCount: CPF_CNPJ_QUERY_DEFINITIONS.length,
    });
    expect(result.cpfcnpj.error).toContain('temporariamente indisponível');
    expect(result.apibrasil).toEqual({ balanceCents: 123_456, error: null });
    expect(Number.isNaN(Date.parse(result.checkedAt))).toBe(false);
  });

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

    expect(result.modules).toBe(CPF_CNPJ_QUERY_DEFINITIONS.length);
    expect(result.skipped).toBe(0);
    expect(result.alerts).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(CPF_CNPJ_QUERY_DEFINITIONS.length);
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
