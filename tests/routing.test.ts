import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryStore } from './helpers/memory-store.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

function checkDigit(value: string, weights: number[]): number {
  const sum = [...value].reduce((total, character, index) =>
    total + (character.charCodeAt(0) - 48) * weights[index]!, 0);
  const remainder = sum % 11;
  return remainder < 2 ? 0 : 11 - remainder;
}

describe('roteamento pela seleção do pacote', () => {
  it('envia CNPJ alfanumérico para o pacote CNPJ C (#10)', async () => {
    vi.stubEnv('CPF_CNPJ_API_TOKEN', 'cpfcnpj_route_token');
    const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => new Response(JSON.stringify({
      status: 1,
      data: { razaoSocial: 'Empresa Exemplo', situacaoCadastral: 'ATIVA' },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const { runQuery } = await import('../supabase/functions/_shared/queries.ts');
    const store = new MemoryStore();
    await store.insert('users', { id: 'u1', wallet_balance_cents: 100_000, status: 'active' });

    const base = '12ABC34501DE';
    const first = checkDigit(base, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
    const cnpj = `${base}${first}${checkDigit(`${base}${first}`, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])}`;
    const result = await runQuery(store, {
      userId: 'u1',
      entity: 'EMPRESA',
      keyType: 'cnpj',
      keyValue: cnpj.toLowerCase(),
      moduleKey: 'cnpj-c',
    });

    expect(result.status).toBe('completed');
    expect(result.provider).toBe('cpfcnpj');
    expect(result.module_key).toBe('cnpj-c');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://api.cpfcnpj.com.br/cpfcnpj_route_token/10/${cnpj}`);
    expect(init.method).toBeUndefined();
  });
});
