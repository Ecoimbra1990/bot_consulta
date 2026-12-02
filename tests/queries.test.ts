import { describe, expect, it, vi } from 'vitest';
import type { QueryProvider } from '../supabase/functions/_shared/provider.ts';
import { encryptText, sha256Hex } from '../supabase/functions/_shared/crypto.ts';
import { normalizeModuleInput } from '../supabase/functions/_shared/modules.ts';
import { runQuery } from '../supabase/functions/_shared/queries.ts';
import type { Row } from '../supabase/functions/_shared/types.ts';
import { InsufficientBalanceError } from '../supabase/functions/_shared/wallet.ts';
import { MemoryStore } from './helpers/memory-store.ts';

function fakeProvider(): QueryProvider {
  const result = {
    provider: 'cpfcnpj',
    ok: true,
    normalized: { provider: 'cpfcnpj', data: { nome: 'PESSOA EXEMPLO' } },
    raw: { status: 1, data: { nome: 'PESSOA EXEMPLO' } },
    error: '',
    cost_cents: 0,
  };
  return {
    name: 'cpfcnpj',
    queryModule: vi.fn(async () => result),
    packageBalance: vi.fn(async () => 10),
  };
}

function fakeApiBrasilProvider(): QueryProvider {
  return {
    name: 'apibrasil',
    queryModule: vi.fn(async () => ({
      provider: 'apibrasil',
      ok: true,
      normalized: { provider: 'apibrasil', data: { situacao: 'nada_consta' } },
      raw: { error: false, data: { dados: { situacao: 'nada_consta' } } },
      error: '',
      cost_cents: 0,
    })),
  };
}

async function seedUser(store: MemoryStore, id: string, walletBalanceCents = 100_000): Promise<void> {
  await store.insert('users', { id, wallet_balance_cents: walletBalanceCents, status: 'active' });
}

async function balance(store: MemoryStore, id: string): Promise<number> {
  const user = await store.selectById('users', id);
  return Number(user?.wallet_balance_cents ?? 0);
}

class FailingCacheStore extends MemoryStore {
  override async upsert(table: string, row: Row, onConflict = 'id'): Promise<Row> {
    if (table === 'query_cache') {
      throw new Error("Could not find the 'module_key' column of 'query_cache' in the schema cache");
    }
    return super.upsert(table, row, onConflict);
  }
}

class FailingRefundStore extends MemoryStore {
  override async rpc(name: string, args: Row): Promise<any> {
    if (name === 'wallet_credit' && String(args.p_reference).startsWith('refund:')) {
      throw new Error('wallet indisponível');
    }
    return super.rpc(name, args);
  }
}

class LostRefundResponseStore extends MemoryStore {
  override async rpc(name: string, args: Row): Promise<any> {
    const result = await super.rpc(name, args);
    if (name === 'wallet_credit' && String(args.p_reference).startsWith('refund:')) {
      throw new Error('resposta da carteira perdida');
    }
    return result;
  }
}

class FailingResultStore extends MemoryStore {
  failResultWrites = true;

  override async upsert(table: string, row: Row, onConflict = 'id'): Promise<Row> {
    if (this.failResultWrites && table === 'query_results') {
      throw new Error('resultado indisponível');
    }
    return super.upsert(table, row, onConflict);
  }
}

describe('execução de consultas', () => {
  it('valida CPF antes de chamar o provedor', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1');
    const provider = fakeProvider();
    await expect(runQuery(store, { userId: 'u1', entity: 'PF', keyType: 'cpf', keyValue: '11111111111', provider })).rejects.toThrow('CPF inválido');
    expect(provider.queryModule).not.toHaveBeenCalled();
  });

  it('cobra uma consulta, reaproveita o cache do titular e não compartilha resultado entre usuários', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1');
    await seedUser(store, 'u2');
    const provider = fakeProvider();
    const input = { userId: 'u1', entity: 'PF', keyType: 'cpf', keyValue: '52998224725', provider };
    const first = await runQuery(store, input);
    expect(first.status).toBe('completed');
    expect(first.provider).toBe('cpfcnpj');
    expect(first.charged_cents).toBe(70);
    expect(await balance(store, 'u1')).toBe(99_930);
    const second = await runQuery(store, input);
    expect(second.provider).toBe('cache');
    expect(second.charged_cents).toBe(0);
    expect(provider.queryModule).toHaveBeenCalledTimes(1);
    expect(await balance(store, 'u1')).toBe(99_930);

    await runQuery(store, { ...input, userId: 'u2' });
    expect(provider.queryModule).toHaveBeenCalledTimes(2);
    expect(await balance(store, 'u2')).toBe(99_930);
    expect(await store.count('query_results')).toBe(3);
  });

  it('migra respostas CPF.CNPJ antigas do cache sem chamar o provedor novamente', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1');
    const previousKeyHash = await sha256Hex('u1:PF:cpf:full:cpf-h:52998224725');
    const rawResponse = {
      status: 1,
      pacoteUsado: 14,
      saldo: 7,
      consultaID: '1234567890123456',
      delay: 0.01,
      nome: 'Pessoa Exemplo',
      pep: true,
      relacionados: [{ nome: 'Contato' }],
    };
    await store.insert('query_cache', {
      key_hash: previousKeyHash,
      entity: 'PF',
      key_type: 'cpf',
      module_key: 'cpf-h',
      raw_encrypted: await encryptText(JSON.stringify(rawResponse)),
      normalized_json: { provider: 'cpfcnpj', module_key: 'cpf-h', data: {} },
      is_mock: false,
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    });
    const provider = fakeProvider();

    const result = await runQuery(store, {
      userId: 'u1',
      entity: 'PF',
      keyType: 'cpf',
      keyValue: '52998224725',
      moduleKey: 'cpf-h',
      provider,
    });

    expect(result.provider).toBe('cache');
    expect(result.charged_cents).toBe(0);
    expect(provider.queryModule).not.toHaveBeenCalled();
    const savedResult = await store.selectById('query_results', result.id, 'query_id');
    expect(savedResult?.normalized_json.data).toEqual({
      nome: 'Pessoa Exemplo',
      pep: true,
      relacionados: [{ nome: 'Contato' }],
    });
    expect(savedResult?.normalized_json.response_format_version).toBe(2);
    const updatedCache = await store.selectById('query_cache', previousKeyHash, 'key_hash');
    expect(updatedCache?.normalized_json.data).toEqual(savedResult?.normalized_json.data);
    expect(updatedCache?.normalized_json.response_format_version).toBe(2);
  });

  it('não disponibiliza resultado em cache de módulo desativado', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1');
    const provider = fakeProvider();
    const input = {
      userId: 'u1',
      entity: 'PF',
      keyType: 'cpf',
      keyValue: '52998224725',
      provider,
    };

    await runQuery(store, input);
    await store.insert('api_modules', normalizeModuleInput({
      module_key: 'cpf-lookalike',
      cost_cents: 27,
      active: false,
    }));

    await expect(runQuery(store, input)).rejects.toThrow('Módulo cpf-lookalike não está ativo');
    expect(provider.queryModule).toHaveBeenCalledTimes(1);
    expect(await store.count('queries')).toBe(1);
  });

  it('envia para o pacote explicitamente escolhido e aplica seu preço cadastrado', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1');
    await store.insert('api_modules', normalizeModuleInput({ module_key: 'cpf-h', cost_cents: 34, margin_percent: 51.43 }));
    const provider = fakeProvider();

    const result = await runQuery(store, {
      userId: 'u1',
      entity: 'PF',
      keyType: 'cpf',
      keyValue: '52998224725',
      moduleKey: 'cpf-h',
      provider,
    });

    expect(result.status).toBe('completed');
    expect(provider.queryModule).toHaveBeenCalledWith(
      expect.objectContaining({ moduleKey: 'cpf-h', packageId: 14 }),
      '52998224725',
    );
    expect(result.charged_cents).toBe(70);
  });

  it('envia CPF F ao pacote #3 e aplica o custo e a margem configurados', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1');
    await store.insert('api_modules', normalizeModuleInput({
      module_key: 'cpf-f',
      cost_cents: 135,
      margin_percent: 40,
    }));
    const provider = fakeProvider();

    const result = await runQuery(store, {
      userId: 'u1',
      entity: 'PF',
      keyType: 'cpf',
      keyValue: '52998224725',
      moduleKey: 'cpf-f',
      provider,
    });

    expect(result.status).toBe('completed');
    expect(provider.queryModule).toHaveBeenCalledWith(
      expect.objectContaining({ moduleKey: 'cpf-f', packageId: 3 }),
      '52998224725',
    );
    expect(result.cost_cents).toBe(135);
    expect(result.charged_cents).toBe(225);
  });

  it('não executa nem cobra se o preço mudar depois de exibido ao usuário', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1');
    await store.insert('api_modules', normalizeModuleInput({
      module_key: 'cpf-f',
      cost_cents: 135,
      margin_percent: 40,
    }));
    await store.update('api_modules', 'cpf-f', { cost_cents: 150 }, 'module_key');
    const provider = fakeProvider();

    await expect(runQuery(store, {
      userId: 'u1',
      entity: 'PF',
      keyType: 'cpf',
      keyValue: '52998224725',
      moduleKey: 'cpf-f',
      expectedPriceCents: 225,
      provider,
    })).rejects.toMatchObject({ name: 'QueryPriceChangedError', currentPriceCents: 250 });

    expect(provider.queryModule).not.toHaveBeenCalled();
    expect(await store.count('queries')).toBe(0);
    expect(await balance(store, 'u1')).toBe(100_000);
  });

  it('não falha a consulta quando a gravação do cache apresenta erro', async () => {
    const store = new FailingCacheStore();
    await seedUser(store, 'u1');
    const result = await runQuery(store, {
      userId: 'u1',
      entity: 'PF',
      keyType: 'cpf',
      keyValue: '52998224725',
      provider: fakeProvider(),
    });
    expect(result.status).toBe('completed');
    expect(result.charged_cents).toBe(70);
    expect(await balance(store, 'u1')).toBe(99_930);
  });

  it('estorna o valor quando o provedor falha', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1');
    const provider = fakeProvider();
    vi.mocked(provider.queryModule).mockResolvedValueOnce({
      provider: 'cpfcnpj',
      ok: false,
      normalized: {},
      raw: {},
      error: 'Créditos insuficientes',
      cost_cents: 0,
    });
    const result = await runQuery(store, {
      userId: 'u1',
      entity: 'PF',
      keyType: 'cpf',
      keyValue: '52998224725',
      provider,
    });
    expect(result.status).toBe('failed');
    expect(result.error).toBe('Créditos insuficientes');
    expect(result.charged_cents).toBe(0);
    expect(await balance(store, 'u1')).toBe(100_000);
    const movements = await store.select('wallet_transactions', { eq: { user_id: 'u1' } });
    expect(movements.map((item) => item.kind)).toEqual(['debit', 'refund']);
  });

  it('mantém a cobrança visível e alerta quando o estorno não pode ser confirmado', async () => {
    const store = new FailingRefundStore();
    await seedUser(store, 'u1');
    const provider = fakeProvider();
    vi.mocked(provider.queryModule).mockResolvedValueOnce({
      provider: 'cpfcnpj',
      ok: false,
      normalized: {},
      raw: {},
      error: 'Provedor indisponível',
      cost_cents: 0,
    });

    const result = await runQuery(store, {
      userId: 'u1',
      entity: 'PF',
      keyType: 'cpf',
      keyValue: '52998224725',
      provider,
    });

    expect(result).toMatchObject({ status: 'failed', charged_cents: 70 });
    expect(result.error).toContain('Estorno pendente');
    expect(await balance(store, 'u1')).toBe(99_930);
  });

  it('reconcilia estorno concluído quando a resposta da RPC se perde', async () => {
    const store = new LostRefundResponseStore();
    await seedUser(store, 'u1');
    const provider = fakeProvider();
    vi.mocked(provider.queryModule).mockResolvedValueOnce({
      provider: 'cpfcnpj',
      ok: false,
      normalized: {},
      raw: {},
      error: 'Provedor indisponível',
      cost_cents: 0,
    });

    const result = await runQuery(store, {
      userId: 'u1',
      entity: 'PF',
      keyType: 'cpf',
      keyValue: '52998224725',
      provider,
    });

    expect(result).toMatchObject({ status: 'failed', charged_cents: 0 });
    expect(result.error).not.toContain('Estorno pendente');
    expect(await balance(store, 'u1')).toBe(100_000);
    expect(await store.count('wallet_transactions')).toBe(2);
  });

  it('estorna a cobrança quando não consegue salvar o resultado do provedor', async () => {
    const store = new FailingResultStore();
    await seedUser(store, 'u1');

    const result = await runQuery(store, {
      userId: 'u1',
      entity: 'PF',
      keyType: 'cpf',
      keyValue: '52998224725',
      provider: fakeProvider(),
    });

    expect(result).toMatchObject({ status: 'failed', charged_cents: 0 });
    expect(result.error).toContain('Falha ao salvar o resultado');
    expect(await balance(store, 'u1')).toBe(100_000);
    expect(await store.count('query_results')).toBe(0);
  });

  it('marca a consulta como falha sem cobrança se não consegue carregar o cache', async () => {
    const store = new FailingResultStore();
    store.failResultWrites = false;
    await seedUser(store, 'u1');
    const input = {
      userId: 'u1',
      entity: 'PF' as const,
      keyType: 'cpf' as const,
      keyValue: '52998224725',
      provider: fakeProvider(),
    };
    await runQuery(store, input);
    const balanceBeforeCache = await balance(store, 'u1');
    store.failResultWrites = true;

    await expect(runQuery(store, input)).rejects.toThrow('Não foi possível carregar o resultado em cache');

    const queries = await store.select('queries');
    expect(queries).toHaveLength(2);
    expect(queries.find((query) => query.status === 'failed'))
      .toMatchObject({ status: 'failed', charged_cents: 0 });
    expect(await balance(store, 'u1')).toBe(balanceBeforeCache);
  });

  it('valida CPF ou CNPJ para o pacote de protestos', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1');
    const provider = fakeProvider();
    const result = await runQuery(store, {
      userId: 'u1',
      entity: 'DOCUMENTO',
      keyType: 'cpf_cnpj',
      keyValue: '52998224725',
      moduleKey: 'protestos-cartorio-nacional',
      provider,
    });
    expect(result.status).toBe('completed');
    expect(provider.queryModule).toHaveBeenCalledWith(
      expect.objectContaining({ packageId: 303, entity: 'DOCUMENTO' }),
      '52998224725',
    );
    await expect(runQuery(store, {
      userId: 'u1',
      entity: 'DOCUMENTO',
      keyType: 'cpf_cnpj',
      keyValue: 'invalid',
      moduleKey: 'protestos-cartorio-nacional',
      provider,
    })).rejects.toThrow('Informe um CPF ou CNPJ válido');
  });

  it('valida entradas APIBrasil, cobra custo/margem e isola o cache por todos os campos', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1');
    const provider = fakeApiBrasilProvider();
    const baseInput = {
      userId: 'u1',
      entity: 'DOCUMENTO',
      keyType: 'cpf_cnpj',
      keyValue: '52998224725',
      moduleKey: 'trf-certidao',
      inputs: { documento: '52998224725', regiao: '1', tipo_certidao: 'CÍVEL' },
      provider,
    };

    const first = await runQuery(store, baseInput);
    const second = await runQuery(store, {
      ...baseInput,
      inputs: { ...baseInput.inputs, regiao: '2' },
    });

    expect(first).toMatchObject({ status: 'completed', cost_cents: 79, charged_cents: 105 });
    expect(second).toMatchObject({ status: 'completed', charged_cents: 105 });
    expect(provider.queryModule).toHaveBeenCalledTimes(2);
    expect(provider.queryModule).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ moduleKey: 'trf-certidao' }),
      { documento: '52998224725', regiao: '1', tipo_certidao: 'civel' },
      first.id,
    );
    expect(provider.queryModule).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ moduleKey: 'trf-certidao' }),
      { documento: '52998224725', regiao: '2', tipo_certidao: 'civel' },
      second.id,
    );
    expect(await balance(store, 'u1')).toBe(99_790);
  });

  it('normaliza certidão TJ e município antes de chamar o provedor', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1');
    const provider = fakeApiBrasilProvider();

    await runQuery(store, {
      userId: 'u1',
      entity: 'DOCUMENTO',
      keyType: 'cpf_cnpj',
      keyValue: '52998224725',
      moduleKey: 'tj-certidao',
      inputs: { documento: '52998224725', uf: 'SP', tipo_certidao: 'FAMÍLIA' },
      provider,
    });

    expect(provider.queryModule).toHaveBeenCalledWith(
      expect.objectContaining({ moduleKey: 'tj-certidao' }),
      { documento: '52998224725', uf: 'SP', tipo_certidao: 'familia' },
      expect.any(String),
    );

    const municipalityStore = new MemoryStore();
    await seedUser(municipalityStore, 'u1');
    const municipalityProvider = fakeApiBrasilProvider();
    await runQuery(municipalityStore, {
      userId: 'u1',
      entity: 'DOCUMENTO',
      keyType: 'cpf_cnpj',
      keyValue: '52998224725',
      moduleKey: 'cnd-municipal',
      inputs: { documento: '52998224725', municipio: 'São Paulo-sp' },
      provider: municipalityProvider,
    });
    expect(municipalityProvider.queryModule).toHaveBeenCalledWith(
      expect.objectContaining({ moduleKey: 'cnd-municipal' }),
      { documento: '52998224725', municipio: 'Sao Paulo-SP' },
      expect.any(String),
    );
  });

  it('rejeita tipo de certidão inválido antes de reservar saldo', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1');
    const provider = fakeApiBrasilProvider();

    await expect(runQuery(store, {
      userId: 'u1',
      entity: 'DOCUMENTO',
      keyType: 'cpf_cnpj',
      keyValue: '52998224725',
      moduleKey: 'trf-certidao',
      inputs: { documento: '52998224725', regiao: '1', tipo_certidao: 'qualquer' },
      provider,
    })).rejects.toThrow('Tipo de certidão inválido');
    expect(provider.queryModule).not.toHaveBeenCalled();
    expect(await balance(store, 'u1')).toBe(100_000);
  });

  it('rejeita NIS com dígito verificador inválido antes de reservar saldo', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1');
    const provider = fakeApiBrasilProvider();

    await expect(runQuery(store, {
      userId: 'u1',
      entity: 'NIS',
      keyType: 'nis',
      keyValue: '12345678910',
      moduleKey: 'bolsa-familia-nis',
      provider,
    })).rejects.toThrow('dígito verificador');
    expect(provider.queryModule).not.toHaveBeenCalled();
    expect(await balance(store, 'u1')).toBe(100_000);
  });

  it('rejeita município fora do formato Cidade-UF antes de reservar saldo', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1');
    const provider = fakeApiBrasilProvider();

    await expect(runQuery(store, {
      userId: 'u1',
      entity: 'DOCUMENTO',
      keyType: 'cpf_cnpj',
      keyValue: '52998224725',
      moduleKey: 'cnd-municipal',
      inputs: { documento: '52998224725', municipio: 'São Paulo' },
      provider,
    })).rejects.toThrow('Cidade-UF');
    expect(provider.queryModule).not.toHaveBeenCalled();
    expect(await balance(store, 'u1')).toBe(100_000);
  });

  it('rejeita região TRF fora do intervalo antes de chamar ou cobrar APIBrasil', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1');
    const provider = fakeApiBrasilProvider();

    await expect(runQuery(store, {
      userId: 'u1',
      entity: 'DOCUMENTO',
      keyType: 'cpf_cnpj',
      keyValue: '52998224725',
      moduleKey: 'trf-certidao',
      inputs: { documento: '52998224725', regiao: '7', tipo_certidao: 'civel' },
      provider,
    })).rejects.toThrow('Informe uma região do TRF entre 1 e 6.');

    expect(provider.queryModule).not.toHaveBeenCalled();
    expect(await balance(store, 'u1')).toBe(100_000);
  });

  it('não chama nem cobra APIBrasil quando uma entrada obrigatória é inválida', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1');
    const provider = fakeApiBrasilProvider();

    await expect(runQuery(store, {
      userId: 'u1',
      entity: 'PF',
      keyType: 'cpf',
      keyValue: '52998224725',
      moduleKey: 'tse-crimes-eleitorais',
      inputs: { cpf: '52998224725', nome: 'Fulano', nome_mae: '', data_nascimento: '01/01/1990' },
      provider,
    })).rejects.toThrow('Nome da mãe é obrigatório');

    expect(provider.queryModule).not.toHaveBeenCalled();
    expect(await balance(store, 'u1')).toBe(100_000);
  });

  it('rejeita quando o identificador principal diverge dos campos enviados ao provedor', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1');
    const provider = fakeApiBrasilProvider();

    await expect(runQuery(store, {
      userId: 'u1',
      entity: 'VEICULO',
      keyType: 'placa',
      keyValue: 'ABC1D23',
      moduleKey: 'multas-renainf',
      inputs: { placa: 'XYZ1A23' },
      provider,
    })).rejects.toThrow('não corresponde ao valor principal');

    expect(provider.queryModule).not.toHaveBeenCalled();
    expect(await balance(store, 'u1')).toBe(100_000);
  });

  it('bloqueia consulta com saldo insuficiente', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1', 10);
    await expect(runQuery(store, {
      userId: 'u1',
      entity: 'PF',
      keyType: 'cpf',
      keyValue: '52998224725',
      provider: fakeProvider(),
    })).rejects.toBeInstanceOf(InsufficientBalanceError);
  });
});
