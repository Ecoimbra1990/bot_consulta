import { describe, expect, it, vi } from 'vitest';
import type { QueryProvider } from '../supabase/functions/_shared/provider.ts';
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
