import { afterEach, describe, expect, it, vi } from 'vitest';
import { APIBRASIL_QUERY_DEFINITIONS } from '../supabase/functions/_shared/modules.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('adapter APIBrasil', () => {
  it('consulta o saldo da conta pelo endpoint oficial e converte o valor brasileiro para centavos', async () => {
    vi.stubEnv('APIBRASIL_TOKEN', 'apibrasil_test_token');
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => json({
      error: false,
      balance: '152.570,25',
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { ApiBrasilAdapter } = await import('../supabase/functions/_shared/provider.ts');

    const balanceCents = await new ApiBrasilAdapter().accountBalanceCents();

    expect(balanceCents).toBe(15_257_025);
    const [url, init] = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit];
    expect(String(url)).toBe('https://gateway.apibrasil.io/api/v2/balance');
    expect(init.method).toBeUndefined();
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer apibrasil_test_token');
  });

  it('interpreta ponto sem vírgula como separador decimal no saldo APIBrasil', async () => {
    vi.stubEnv('APIBRASIL_TOKEN', 'apibrasil_test_token');
    vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => json({
      error: false,
      balance: '35.560',
    })));
    const { ApiBrasilAdapter } = await import('../supabase/functions/_shared/provider.ts');

    await expect(new ApiBrasilAdapter().accountBalanceCents()).resolves.toBe(3_556);
  });

  it('rejeita uma resposta de saldo inválida sem retornar zero como saldo real', async () => {
    vi.stubEnv('APIBRASIL_TOKEN', 'apibrasil_test_token');
    vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => json({
      error: false,
      balance: 'indisponível',
    })));
    const { ApiBrasilAdapter } = await import('../supabase/functions/_shared/provider.ts');

    await expect(new ApiBrasilAdapter().accountBalanceCents()).rejects.toThrow('Saldo inválido');
  });

  it('envia POST autenticado para a rota fixa e reconhece o envelope de sucesso', async () => {
    vi.stubEnv('APIBRASIL_TOKEN', 'apibrasil_test_token');
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => json({
      error: false,
      data: { dados: { placa: 'ABC1D23', multas: [] } },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { ApiBrasilAdapter } = await import('../supabase/functions/_shared/provider.ts');
    const definition = APIBRASIL_QUERY_DEFINITIONS.find((item) => item.moduleKey === 'multas-renainf')!;

    const result = await new ApiBrasilAdapter().queryModule(definition, { placa: 'ABC1D23' }, 'query-123');

    expect(result).toMatchObject({
      provider: 'apibrasil',
      ok: true,
      normalized: {
        provider: 'apibrasil',
        module_key: 'multas-renainf',
        data: { placa: 'ABC1D23', multas: [] },
      },
    });
    const [url, init] = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit];
    expect(String(url)).toBe('https://gateway.apibrasil.io/api/v2/consulta/veiculos/credits');
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer apibrasil_test_token');
    expect(new Headers(init.headers).get('Idempotency-Key')).toBe('query-123');
    expect(JSON.parse(String(init.body))).toEqual({ tipo: 'renainf', placa: 'ABC1D23' });
  });

  it('normaliza também o envelope response usado por APIs que retornam documentos', async () => {
    vi.stubEnv('APIBRASIL_TOKEN', 'apibrasil_test_token');
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => json({
      error: false,
      response: {
        uf: 'BA',
        placa: 'ABC1234',
        pdf: 'https://gateway.apibrasil.io/proxy/?u=host%2Fpdf%2F123',
      },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { ApiBrasilAdapter } = await import('../supabase/functions/_shared/provider.ts');
    const definition = APIBRASIL_QUERY_DEFINITIONS.find((item) => item.moduleKey === 'documento-crlv-ba')!;

    const result = await new ApiBrasilAdapter().queryModule(definition, {
      placa: 'ABC1234',
      renavam: '00000000000',
      cpf: '00000000000',
    });

    expect(result.normalized.data).toEqual({
      uf: 'BA',
      placa: 'ABC1234',
      pdf: 'https://gateway.apibrasil.io/proxy/?u=host%2Fpdf%2F123',
    });
  });

  it('usa o tipo e a rota oficiais de Antecedentes PF e Certidão Estadual PJ', async () => {
    vi.stubEnv('APIBRASIL_TOKEN', 'apibrasil_test_token');
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => json({ error: false, data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const { ApiBrasilAdapter } = await import('../supabase/functions/_shared/provider.ts');
    const adapter = new ApiBrasilAdapter();
    const antecedentes = APIBRASIL_QUERY_DEFINITIONS.find((item) => item.moduleKey === 'pf-antecedentes')!;
    const cndEmpresa = APIBRASIL_QUERY_DEFINITIONS.find((item) => item.moduleKey === 'certidao-negativa-de-debitos-pj')!;

    await adapter.queryModule(antecedentes, { cpf: '52998224725' });
    await adapter.queryModule(cndEmpresa, { cnpj: '11222333000181', uf: 'MG' });

    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      'https://gateway.apibrasil.io/api/v2/consulta/cpf/credits',
      'https://gateway.apibrasil.io/api/v2/consulta/cnpj/credits',
    ]);
    expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
      { tipo: 'antecedentes-criminais-pf', cpf: '52998224725' },
      { tipo: 'certidao-negativa-de-debitos-pj', cnpj: '11222333000181', uf: 'MG' },
    ]);
  });

  it('envia a região TRF como número conforme o contrato da API', async () => {
    vi.stubEnv('APIBRASIL_TOKEN', 'apibrasil_test_token');
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => json({ error: false, data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const { ApiBrasilAdapter } = await import('../supabase/functions/_shared/provider.ts');
    const definition = APIBRASIL_QUERY_DEFINITIONS.find((item) => item.moduleKey === 'trf-certidao')!;

    await new ApiBrasilAdapter().queryModule(definition, {
      documento: '52998224725',
      regiao: '1',
      tipo_certidao: 'civel',
    });

    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      tipo: 'trf-certidao',
      cpf: '52998224725',
      regiao: 1,
      tipo_certidao: 'civel',
    });
  });

  it('trata erros no corpo com HTTP 200 como falha e não repete a consulta', async () => {
    vi.stubEnv('APIBRASIL_TOKEN', 'apibrasil_test_token');
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => json({
      error: true,
      message: 'Parâmetros inválidos',
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { ApiBrasilAdapter } = await import('../supabase/functions/_shared/provider.ts');
    const definition = APIBRASIL_QUERY_DEFINITIONS.find((item) => item.moduleKey === 'multas-renainf')!;

    const result = await new ApiBrasilAdapter().queryModule(definition, { placa: 'ABC1D23' });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('Parâmetros inválidos');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('converte saldo insuficiente em erro terminal sem expor o token', async () => {
    vi.stubEnv('APIBRASIL_TOKEN', 'secret-provider-token');
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => json({ error: true, message: 'Saldo insuficiente' }, 402));
    vi.stubGlobal('fetch', fetchMock);
    const { ApiBrasilAdapter } = await import('../supabase/functions/_shared/provider.ts');
    const definition = APIBRASIL_QUERY_DEFINITIONS.find((item) => item.moduleKey === 'bpc')!;

    const result = await new ApiBrasilAdapter().queryModule(definition, { cpf: '52998224725' });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('Saldo insuficiente na APIBrasil');
    expect(result.error).not.toContain('secret-provider-token');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
