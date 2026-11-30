import { afterEach, describe, expect, it, vi } from 'vitest';
import { cronAuthorized } from '../supabase/functions/_shared/cron.ts';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('autorização de jobs internos', () => {
  it('rejeita chamadas sem segredo configurado ou com segredo incorreto', () => {
    vi.stubEnv('CRON_SECRET', '');
    expect(cronAuthorized(new Request('https://example.test/job', { headers: { 'x-cron-secret': 'anything' } }))).toBe(false);

    vi.stubEnv('CRON_SECRET', 'secret-value');
    expect(cronAuthorized(new Request('https://example.test/job', { headers: { 'x-cron-secret': 'wrong-value' } }))).toBe(false);
  });

  it('aceita o segredo de cron pelo cabeçalho dedicado ou apikey', () => {
    vi.stubEnv('CRON_SECRET', 'secret-value');
    expect(cronAuthorized(new Request('https://example.test/job', { headers: { 'x-cron-secret': 'secret-value' } }))).toBe(true);
    expect(cronAuthorized(new Request('https://example.test/job', { headers: { apikey: 'secret-value' } }))).toBe(true);
    expect(cronAuthorized(new Request('https://example.test/job', {
      headers: { apikey: 'public-key', 'x-cron-secret': 'secret-value' },
    }))).toBe(true);
  });
});
