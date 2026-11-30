import { describe, expect, it } from 'vitest';
import { activeModules, normalizeModuleInput, PUBLIC_QUERY_DEFINITIONS } from '../supabase/functions/_shared/modules.ts';
import { resolvePrice } from '../supabase/functions/_shared/pricing.ts';
import { MemoryStore } from './helpers/memory-store.ts';

describe('módulos CPF.CNPJ API', () => {
  it('publica somente os dez pacotes autorizados com os respectivos IDs', () => {
    expect(PUBLIC_QUERY_DEFINITIONS.map(({ moduleKey, packageId }) => [moduleKey, packageId])).toEqual([
      ['cpf-lookalike', 21],
      ['cpf-h', 14],
      ['cpf-programas-sociais', 22],
      ['cpf-cns', 24],
      ['cpf-cnh', 29],
      ['cnpj-c', 10],
      ['bin-nacional-completa', 503],
      ['leilao-plus', 513],
      ['protestos-cartorio-nacional', 303],
      ['credito-completo-pf-cadastro-positivo', 315],
    ]);
    expect(PUBLIC_QUERY_DEFINITIONS.map(({ label }) => label)).toEqual([
      'CPF - Consulta básica',
      'CPF - Relacionamentos',
      'CPF - Programas sociais',
      'CPF - Cartão Nacional de Saúde (CNS)',
      'CPF - Carteira de Habilitação (CNH)',
      'CNPJ - Consulta cadastral',
      'Veículo - Dados completos pela placa',
      'Veículo - Histórico de leilão',
      'CPF/CNPJ - Protestos em cartório',
      'CPF - Crédito e Cadastro Positivo',
    ]);
  });

  it('normaliza módulos canônicos e rejeita opções fora do escopo', () => {
    const row = normalizeModuleInput({ module_key: 'cpf-h', cost_cents: 0 });

    expect(row).toMatchObject({
      module_key: 'cpf-h',
      source: 'cpfcnpj',
      endpoint: '/14',
      service_name: '14',
      entity: 'PF',
      key_type: 'cpf',
      active: true,
    });
    expect(() => normalizeModuleInput({ module_key: 'pf-cpf', cost_cents: 1 })).toThrow('Módulo não disponível');
  });

  it('mantém cada módulo CPF/placa como opção separada e oculta os desativados', async () => {
    const store = new MemoryStore();
    for (const definition of PUBLIC_QUERY_DEFINITIONS) {
      await store.insert('api_modules', normalizeModuleInput({ module_key: definition.moduleKey, cost_cents: 0 }));
    }
    await store.update('api_modules', 'cpf-cns', { active: false }, 'module_key');

    const modules = await activeModules(store);

    expect(modules).toHaveLength(9);
    expect(modules.filter((module) => module.entity === 'PF').map((module) => module.packageId)).toEqual([21, 14, 22, 29, 315]);
    expect(modules.filter((module) => module.entity === 'VEICULO').map((module) => module.packageId)).toEqual([503, 513]);
    expect(modules.some((module) => module.moduleKey === 'cpf-cns')).toBe(false);
  });

  it('resolve pacote e preço pelo módulo selecionado, sem misturar opções da mesma entidade', async () => {
    const store = new MemoryStore();
    await store.insert('api_modules', normalizeModuleInput({ module_key: 'cpf-lookalike', cost_cents: 30 }));
    await store.insert('api_modules', normalizeModuleInput({ module_key: 'cpf-h', cost_cents: 70 }));

    const basic = await resolvePrice(store, 'PF', 'cpf', 'full', 'cpf-lookalike');
    const relationship = await resolvePrice(store, 'PF', 'cpf', 'full', 'cpf-h');

    expect(basic).toMatchObject({ provider: 'cpfcnpj', moduleKey: 'cpf-lookalike', endpoint: '/21', costCents: 30, priceCents: 60 });
    expect(relationship).toMatchObject({ provider: 'cpfcnpj', moduleKey: 'cpf-h', endpoint: '/14', costCents: 70, priceCents: 140 });
    await expect(resolvePrice(store, 'PF', 'cpf', 'full', 'cnpj-c')).rejects.toThrow('Consulta não disponível');
  });

  it('oferece as opções estáticas quando ainda não há linhas configuradas', async () => {
    const modules = await activeModules(new MemoryStore());
    expect(modules.map((module) => module.packageId)).toEqual([21, 14, 22, 24, 29, 10, 503, 513, 303, 315]);
  });
});
