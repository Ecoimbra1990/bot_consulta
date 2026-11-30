import { afterEach, describe, expect, it, vi } from 'vitest';
import { PUBLIC_QUERY_DEFINITIONS } from '../supabase/functions/_shared/modules.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('adapter CPF.CNPJ API', () => {
  it('consulta o pacote selecionado por GET e normaliza os dados sem expor o token em erros', async () => {
    vi.stubEnv('CPF_CNPJ_API_TOKEN', 'cpfcnpj_test_token');
    const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => json({
      status: 1,
      pacoteUsado: 14,
      saldo: 7,
      consultaID: '1234567890123456',
      delay: 0.01,
      nome: 'Pessoa Exemplo',
      pep: true,
      relacionados: [{ nome: 'Contato' }],
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { CpfCnpjAdapter } = await import('../supabase/functions/_shared/provider.ts');

    const result = await new CpfCnpjAdapter().queryModule(
      PUBLIC_QUERY_DEFINITIONS.find((item) => item.packageId === 14)!,
      '52998224725',
    );

    expect(result).toMatchObject({
      provider: 'cpfcnpj',
      ok: true,
      normalized: {
        entity: 'PF',
        module_key: 'cpf-h',
        module_label: 'CPF - Relacionamentos',
        package_id: 14,
        document: '52998224725',
        data: { nome: 'Pessoa Exemplo', pep: true, relacionados: [{ nome: 'Contato' }] },
      },
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.cpfcnpj.com.br/cpfcnpj_test_token/14/52998224725');
    expect(init.method).toBeUndefined();
    expect(init.headers).toEqual({ Accept: 'application/json' });
  });

  it.each([21, 3, 22, 24, 29, 10])(
    'mantém os campos de resultado no nível raiz do pacote síncrono %d',
    async (packageId) => {
      vi.stubEnv('CPF_CNPJ_API_TOKEN', 'test-token');
      const payload = packageId === 3
        ? {
          nome: 'Pessoa Exemplo',
          data_nascimento: '01/01/1980',
          genero: 'F',
          endereco: {
            logradouro: 'Rua Exemplo',
            numero: '123',
            complemento: 'Apto 4',
            bairro: 'Centro',
            cidade: 'São Paulo',
            uf: 'SP',
            cep: '01000000',
          },
        }
        : { nome: 'Pessoa Exemplo', situacao: 'ATIVA' };
      vi.stubGlobal('fetch', vi.fn(async () => json({
        status: 1,
        pacoteUsado: packageId,
        saldo: 7,
        consultaID: '1234567890123456',
        delay: 0.01,
        ...payload,
      })));
      const { CpfCnpjAdapter } = await import('../supabase/functions/_shared/provider.ts');
      const definition = PUBLIC_QUERY_DEFINITIONS.find((item) => item.packageId === packageId)!;

      const result = await new CpfCnpjAdapter().queryModule(definition, '52998224725');

      expect(result.ok).toBe(true);
      expect(result.normalized.data).toEqual(payload);
    },
  );

  it.each([303, 315, 503, 513])(
    'extrai o campo data do pacote assíncrono %d sem incluir o envelope',
    async (packageId) => {
      vi.stubEnv('CPF_CNPJ_API_TOKEN', 'test-token');
      const payload = { resultado: 'Dados retornados' };
      vi.stubGlobal('fetch', vi.fn(async () => json({
        status: 1,
        pacoteUsado: packageId,
        saldo: 7,
        consultaID: '1234567890123456',
        delay: 0.01,
        estado: 'concluido',
        documento: 'documento-teste',
        situacao: 'concluida',
        data: payload,
      })));
      const { CpfCnpjAdapter } = await import('../supabase/functions/_shared/provider.ts');
      const definition = PUBLIC_QUERY_DEFINITIONS.find((item) => item.packageId === packageId)!;

      const result = await new CpfCnpjAdapter().queryModule(definition, '52998224725');

      expect(result.ok).toBe(true);
      expect(result.normalized.data).toEqual(payload);
    },
  );

  it('repete a mesma consulta veicular após 60 segundos enquanto o pacote processa', async () => {
    vi.stubEnv('CPF_CNPJ_API_TOKEN', 'test-token');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ status: 1, estado: 'processando' }))
      .mockResolvedValueOnce(json({ status: 1, estado: 'concluido', data: { placa: 'ABC1D23', marca: 'Fiat' } }));
    vi.stubGlobal('fetch', fetchMock);
    vi.useFakeTimers();
    const { CpfCnpjAdapter } = await import('../supabase/functions/_shared/provider.ts');
    const task = new CpfCnpjAdapter().queryModule(
      PUBLIC_QUERY_DEFINITIONS.find((item) => item.packageId === 503)!,
      'ABC1D23',
    );

    await vi.advanceTimersByTimeAsync(60_000);
    const result = await task;

    expect(result.ok).toBe(true);
    expect(result.normalized.data).toEqual({ placa: 'ABC1D23', marca: 'Fiat' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://api.cpfcnpj.com.br/test-token/503/ABC1D23',
      'https://api.cpfcnpj.com.br/test-token/503/ABC1D23',
    ]);
  });

  it('mapeia erros do provedor sem devolver token nem dados de autenticação', async () => {
    vi.stubEnv('CPF_CNPJ_API_TOKEN', 'secret-test-token');
    const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => json({ status: 0, erro: 'Créditos insuficientes!', erroCodigo: 1001 }));
    vi.stubGlobal('fetch', fetchMock);
    const { CpfCnpjAdapter } = await import('../supabase/functions/_shared/provider.ts');

    const result = await new CpfCnpjAdapter().queryModule(PUBLIC_QUERY_DEFINITIONS[0]!, '52998224725');

    expect(result.ok).toBe(false);
    expect(result.error).toContain('Créditos insuficientes');
    expect(result.error).toContain('1001');
    expect(result.error).not.toContain('secret-test-token');
  });

  it('lê o saldo sem converter quantidade de créditos em moeda', async () => {
    vi.stubEnv('CPF_CNPJ_API_TOKEN', 'test-token');
    const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => json({ status: 1, pacote: { id: 21, nome: 'CPF Lookalike', saldo: 7 } }));
    vi.stubGlobal('fetch', fetchMock);
    const { CpfCnpjAdapter } = await import('../supabase/functions/_shared/provider.ts');

    await expect(new CpfCnpjAdapter().packageBalance(21)).resolves.toBe(7);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.cpfcnpj.com.br/test-token/saldo/21');
  });
});
