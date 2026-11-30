import { afterEach, describe, expect, it, vi } from 'vitest';
import { hmacHex } from '../supabase/functions/_shared/crypto.ts';
import { config } from '../supabase/functions/_shared/env.ts';
import { createPreference, verifyWebhookSignature } from '../supabase/functions/_shared/mercadopago.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('webhook Mercado Pago', () => {
  it('valida assinatura x-signature', async () => {
    const secret = 'webhook-secret';
    const ts = '1700000000';
    const requestId = 'request-1';
    const dataId = '123456';
    const v1 = await hmacHex(secret, `id:${dataId};request-id:${requestId};ts:${ts};`);
    expect(await verifyWebhookSignature(`ts=${ts},v1=${v1}`, requestId, dataId, secret)).toBe(true);
    expect(await verifyWebhookSignature(`ts=${ts},v1=invalido`, requestId, dataId, secret)).toBe(false);
    expect(await verifyWebhookSignature(null, requestId, dataId, secret)).toBe(false);
  });

  it('configura o webhook Supabase no checkout de assinatura', async () => {
    const fetchMock = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify({
      id: 'preference-1',
      init_point: 'https://checkout.example/pay',
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const originalBaseUrl = config.baseUrl;
    config.baseUrl = 'https://bot.example';

    try {
      await createPreference({ externalReference: 'ref-1', title: 'Plano', amountCents: 1500 });
      const requestBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
      expect(requestBody.notification_url).toBe(
        `${config.supabaseUrl.replace(/\/$/, '')}/functions/v1/mercadopago-webhook`,
      );
      expect(requestBody.back_urls.success).toBe('https://bot.example/admin/');
    } finally {
      config.baseUrl = originalBaseUrl;
    }
  });
});
