import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryStore } from './helpers/memory-store.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('catálogo APIBrasil sem Verifica Online', () => {
  it('mantém apenas módulo de placa completo e sem máscara', async () => {
    vi.stubEnv('APIBRASIL_CATALOG_URL', 'https://app.apibrasil.io/precos');
    vi.stubEnv('APIBRASIL_TOKEN', 'test-token');
    const payload = {
      error: false,
      status: 200,
      message: '',
      apis: [
        { service_name: 'fipe-placa', name: 'Dados técnicos da placa com Renavam e chassi', value: 2.8, type: 'Api', mode: 'api' },
        { service_name: 'roubo-furto-v2', name: 'Consulta pela placa com alertas de roubo ou furto', value: 12.5, type: 'Api', mode: 'api' },
        { service_name: 'veicular-360', name: 'Ficha cadastral completa da placa com proprietário sem máscara', value: 4.5, type: 'Api', mode: 'api' },
        { service_name: 'proprietario-atual-v2', name: 'Proprietário atual com documento completo', value: 6.75, type: 'Api', mode: 'api' },
      ],
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 })));

    const { syncApiCatalog } = await import('../supabase/functions/_shared/catalog.ts');
    const { resolvePrice } = await import('../supabase/functions/_shared/pricing.ts');
    const store = new MemoryStore();

    const result = await syncApiCatalog(store);
    const rows = await store.select('api_modules');
    const full = rows.find((row) => row.module_key === 'placa-completa');

    expect(result.alerts).toEqual([]);
    expect(rows.map((row) => row.module_key).sort()).toEqual(['placa-completa']);
    expect(full?.cost_cents).toBe(450);
    expect(full?.source).toBe('apibrasil');
    expect((full?.payload_json as Record<string, unknown>).service_name).toBe('veicular-360');
    expect((await resolvePrice(store, 'VEICULO', 'placa', 'basic')).priceCents).toBe(900);
    expect((await resolvePrice(store, 'VEICULO', 'placa', 'full')).priceCents).toBe(900);
  });
});
