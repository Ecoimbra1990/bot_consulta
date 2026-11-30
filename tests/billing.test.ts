import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCheckout, createPixTopup, expireSubscriptions, mapPaymentStatus, processMercadoPagoPayment } from '../supabase/functions/_shared/billing.ts';
import { debitWallet } from '../supabase/functions/_shared/wallet.ts';
import type { Row } from '../supabase/functions/_shared/types.ts';
import { MemoryStore } from './helpers/memory-store.ts';

class MissingPixColumnsStore extends MemoryStore {
  override async update(table: string, id: string, patch: Row, idColumn = 'id'): Promise<Row | null> {
    if (table === 'payments' && patch.qr_code !== undefined) {
      throw new Error("Could not find the 'qr_code' column of 'payments' in the schema cache");
    }
    return super.update(table, id, patch, idColumn);
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('billing', () => {
  it('mapeia status do Mercado Pago', () => {
    expect(mapPaymentStatus('approved')).toBe('paid');
    expect(mapPaymentStatus('pending')).toBe('pending');
    expect(mapPaymentStatus('rejected')).toBe('failed');
  });

  it('cria checkout legado e ativa assinatura de forma idempotente', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ id: 'pref_1', init_point: 'https://checkout.local/pay' }), { status: 200 })));
    const store = new MemoryStore();
    await store.insert('users', { id: 'u1', status: 'pending', wallet_balance_cents: 0 });
    const plan = await store.insert('plans', { id: 'p1', name: 'Mensal', price_cents: 4990, period_days: 30, active: true, kind: 'legacy' });

    const checkout = await createCheckout(store, { userId: 'u1', planId: String(plan.id) });
    expect(checkout.checkout_url).toBe('https://checkout.local/pay');
    expect(checkout.amount_cents).toBe(4990);

    const payment = {
      id: 987654321,
      status: 'approved',
      external_reference: checkout.external_reference,
      transaction_amount: 49.9,
      currency_id: 'BRL',
    };
    await processMercadoPagoPayment(store, payment);
    await processMercadoPagoPayment(store, payment);

    expect(await store.select('subscriptions', { eq: { external_ref: checkout.external_reference } })).toHaveLength(1);
    expect(await store.count('payments')).toBe(1);
    expect(await store.count('wallet_transactions')).toBe(0);
    const user = await store.selectById('users', 'u1');
    expect(user?.status).toBe('active');
  });

  it('gera PIX e credita saldo uma única vez', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/v1/payments') && init?.method === 'POST') {
        return new Response(JSON.stringify({
          id: 123456,
          status: 'pending',
          point_of_interaction: {
            transaction_data: {
              qr_code: '00020126580014BR.GOV.BCB.PIX',
              qr_code_base64: 'YmFzZTY0',
              ticket_url: 'https://pix.local/pay',
            },
          },
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: 'pref_1', init_point: 'https://checkout.local/pay' }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const store = new MemoryStore();
    await store.insert('users', { id: 'u1', status: 'pending', wallet_balance_cents: 0 });
    const plan = await store.insert('plans', {
      id: 'pkg1',
      name: 'Operacional',
      price_cents: 3000,
      credit_cents: 3500,
      period_days: 0,
      active: true,
      kind: 'package',
    });

    const pix = await createPixTopup(store, {
      userId: 'u1',
      planId: String(plan.id),
      chatId: 555,
      email: 'cliente@example.com',
    });
    expect(pix.qr_code).toContain('PIX');
    expect(pix.credit_cents).toBe(3500);

    const payment = {
      id: 123456,
      status: 'approved',
      external_reference: pix.external_reference,
      transaction_amount: 30,
      currency_id: 'BRL',
    };
    await processMercadoPagoPayment(store, payment);
    await processMercadoPagoPayment(store, payment);

    const user = await store.selectById('users', 'u1');
    expect(user?.wallet_balance_cents).toBe(3500);
    expect(await store.select('wallet_transactions', { eq: { user_id: 'u1' } })).toHaveLength(1);
    expect(await store.count('payments')).toBe(1);
  });

  it('não credita carteira quando o valor ou a moeda do pagamento diverge', async () => {
    const store = new MemoryStore();
    await store.insert('users', { id: 'u1', status: 'pending', wallet_balance_cents: 0 });
    const plan = await store.insert('plans', {
      id: 'pkg1',
      name: 'Operacional',
      price_cents: 3000,
      credit_cents: 3500,
      active: true,
      kind: 'package',
    });
    const pix = await store.insert('payments', {
      user_id: 'u1',
      plan_id: plan.id,
      external_reference: 'pix-mismatch',
      external_id: 'pix-mismatch',
      amount_cents: 3000,
      credit_cents: 3500,
      kind: 'pix',
      status: 'pending',
    });

    const result = await processMercadoPagoPayment(store, {
      id: 123456,
      status: 'approved',
      external_reference: pix.external_reference,
      transaction_amount: 31,
      currency_id: 'USD',
    });

    expect(result).toMatchObject({ status: 'failed' });
    expect(result.error).toContain('Pagamento divergente');
    expect((await store.selectById('users', 'u1'))?.wallet_balance_cents).toBe(0);
    expect(await store.count('wallet_transactions')).toBe(0);
  });

  it('recupera créditos disponíveis quando um pagamento PIX é estornado', async () => {
    const store = new MemoryStore();
    await store.insert('users', { id: 'u1', status: 'pending', wallet_balance_cents: 0 });
    const plan = await store.insert('plans', {
      id: 'pkg1',
      name: 'Operacional',
      price_cents: 3000,
      credit_cents: 3500,
      active: true,
      kind: 'package',
    });
    const pix = await store.insert('payments', {
      user_id: 'u1',
      plan_id: plan.id,
      external_reference: 'pix-refund',
      external_id: 'pix-refund',
      amount_cents: 3000,
      credit_cents: 3500,
      kind: 'pix',
      status: 'pending',
    });
    const paidPayment = {
      id: 123456,
      status: 'approved',
      external_reference: pix.external_reference,
      transaction_amount: 30,
      currency_id: 'BRL',
    };
    await processMercadoPagoPayment(store, paidPayment);
    await debitWallet(store, {
      userId: 'u1',
      amountCents: 1000,
      reference: 'query:spent',
      description: 'Consulta',
    });

    await processMercadoPagoPayment(store, { ...paidPayment, status: 'refunded' });

    expect((await store.selectById('users', 'u1'))).toMatchObject({ status: 'blocked', wallet_balance_cents: 0 });
    expect(await store.select('wallet_transactions', { eq: { user_id: 'u1' } })).toHaveLength(3);
    expect((await store.select('payments'))[0]?.error).toContain('faltam 1000 centavos');
  });

  it('expõe a causa real quando falha ao gerar PIX', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      id: 123456,
      status: 'pending',
      point_of_interaction: {
        transaction_data: {
          qr_code: '00020126580014BR.GOV.BCB.PIX',
          qr_code_base64: 'YmFzZTY0',
        },
      },
    }), { status: 200 })));
    const store = new MissingPixColumnsStore();
    await store.insert('plans', {
      id: 'pkg1',
      name: 'Básico',
      price_cents: 1500,
      credit_cents: 1500,
      active: true,
      kind: 'package',
    });
    await expect(createPixTopup(store, {
      userId: 'u1',
      planId: 'pkg1',
      email: 'cliente@example.com',
    })).rejects.toThrow("Could not find the 'qr_code' column of 'payments' in the schema cache");
  });

  it('expira assinaturas vencidas', async () => {
    const store = new MemoryStore();
    await store.insert('subscriptions', { status: 'active', ends_at: new Date(Date.now() - 86_400_000).toISOString() });
    await store.insert('subscriptions', { status: 'active', ends_at: new Date(Date.now() + 86_400_000).toISOString() });
    expect(await expireSubscriptions(store)).toBe(1);
  });
});
