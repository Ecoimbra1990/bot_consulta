import { describe, expect, it } from 'vitest';
import { activeModules, normalizeModuleInput } from '../supabase/functions/_shared/modules.ts';
import { resolvePrice } from '../supabase/functions/_shared/pricing.ts';
import { MemoryStore } from './helpers/memory-store.ts';

describe('módulos gerenciados pelo administrador', () => {
  it('normaliza um módulo canônico para uso imediato no Telegram', () => {
    const row = normalizeModuleInput({
      module_key: 'placa-completa',
      label: 'Veículos (completo)',
      entity: 'VEICULO',
      key_type: 'placa',
      mode: 'full',
      source: 'verifica-online',
      cost_cents: 120,
      menu_order: 5,
    });

    expect(row.module_key).toBe('placa-completa');
    expect(row.endpoint).toBe('/datasets/veicular_completa/queries');
    expect(row.dataset_key).toBe('veicular_completa');
    expect(row.managed_by).toBe('admin');
    expect(row.active).toBe(true);
  });

  it('rejeita módulos fora das quatro consultas canônicas', () => {
    expect(() => normalizeModuleInput({
      module_key: 'cpf-invalido',
      label: 'CPF inválido',
      entity: 'PF',
      key_type: 'cpf',
      cost_cents: 10,
    })).toThrow('Módulo não disponível');
  });

  it('expõe apenas módulos ativos e válidos para o menu', async () => {
    const store = new MemoryStore();
    await store.insert('api_modules', normalizeModuleInput({
      module_key: 'pf-cpf',
      label: 'Pessoa física (completa)',
      entity: 'PF',
      key_type: 'cpf',
      source: 'apibrasil',
      endpoint: '/consulta/cpf/credits',
      cost_cents: 50,
    }));
    await store.insert('api_modules', {
      ...normalizeModuleInput({
        module_key: 'telefone',
        label: 'Consultar telefone (proprietário)',
        entity: 'TELEFONE',
        key_type: 'telefone',
        source: 'apibrasil',
        endpoint: '/consulta/cpf-cnpj-pelo-telefone/credits',
        cost_cents: 50,
      }),
      active: false,
    });
    await store.insert('api_modules', { module_key: 'quebrado', label: 'Quebrado', active: true });

    const modules = await activeModules(store);

    expect(modules.map((module) => module.moduleKey)).toEqual(['pf-cpf']);
  });

  it('oculta módulos incompletos e usa rótulos em português no menu', async () => {
    const store = new MemoryStore();
    const canonical = normalizeModuleInput({
      module_key: 'placa-completa',
      label: 'Veículos (completo)',
      entity: 'VEICULO',
      key_type: 'placa',
      mode: 'full',
      source: 'verifica-online',
      cost_cents: 120,
    });
    await store.insert('api_modules', {
      ...canonical,
      mode: 'basic',
      dataset_key: 'consulta_placa',
      service_name: 'consulta_placa',
      endpoint: '/datasets/consulta_placa/queries',
      payload_json: {
        ...canonical.payload_json,
        mode: 'basic',
        dataset_key: 'consulta_placa',
        service_name: 'consulta_placa',
      },
    });
    await store.insert('api_modules', canonical);

    const modules = await activeModules(store);

    expect(modules.map((module) => module.moduleKey)).toEqual(['placa-completa']);
    expect(modules[0].label).toBe('Veículos (completo)');
  });

  it('resolve preço e dataset de um módulo cadastrado pelo administrador', async () => {
    const store = new MemoryStore();
    await store.insert('api_modules', normalizeModuleInput({
      module_key: 'placa-completa',
      label: 'Veículos (completo)',
      entity: 'VEICULO',
      key_type: 'placa',
      mode: 'full',
      source: 'verifica-online',
      cost_cents: 120,
    }));

    const price = await resolvePrice(store, 'VEICULO', 'placa', 'full', 'placa-completa');

    expect(price.provider).toBe('verifica-online');
    expect(price.datasetKey).toBe('veicular_completa');
    expect(price.costCents).toBe(120);
    expect(price.priceCents).toBe(240);
    expect(price.source).toBe('catalog');
  });

  it('oferece somente as quatro consultas completas em português', async () => {
    const store = new MemoryStore();
    const modules = [
      ['pf-cpf', 'PF', 'cpf', 'apibrasil', '/consulta/cpf/credits'],
      ['cnpj', 'EMPRESA', 'cnpj', 'verifica-online', '/datasets/cnpj_dados_basicos/queries'],
      ['placa-completa', 'VEICULO', 'placa', 'verifica-online', '/datasets/veicular_completa/queries'],
      ['telefone', 'TELEFONE', 'telefone', 'apibrasil', '/consulta/cpf-cnpj-pelo-telefone/credits'],
    ] as const;
    for (const [moduleKey, entity, keyType, source, endpoint] of modules) {
      await store.insert('api_modules', normalizeModuleInput({
        module_key: moduleKey,
        label: moduleKey,
        entity,
        key_type: keyType,
        mode: 'full',
        source,
        endpoint,
        cost_cents: 100,
      }));
    }
    await store.insert('api_modules', {
      module_key: 'frota-cpf',
      label: 'Frota',
      entity: 'VEICULO_FROTA',
      key_type: 'cpf',
      mode: 'full',
      active: true,
    });
    await store.insert('api_modules', {
      module_key: 'renavam',
      label: 'Renavam',
      entity: 'VEICULO',
      key_type: 'renavam',
      mode: 'full',
      active: true,
    });

    const active = await activeModules(store);

    expect(active.map((module) => module.label)).toEqual([
      'Pessoa física (completa)',
      'Pessoa jurídica (completa)',
      'Veículos (completo)',
      'Consultar telefone (proprietário)',
    ]);
    expect(active.map((module) => module.source)).toEqual([
      'apibrasil',
      'verifica-online',
      'verifica-online',
      'apibrasil',
    ]);
  });

  it('bloqueia consultas fora das quatro opções', async () => {
    await expect(resolvePrice(new MemoryStore(), 'VEICULO', 'cpf', 'full', 'renavam')).rejects.toThrow('Consulta não disponível');
  });
});
