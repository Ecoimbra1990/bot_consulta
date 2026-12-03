import { describe, expect, it } from 'vitest';
import {
  activeModules,
  APIBRASIL_QUERY_DEFINITIONS,
  CPF_CNPJ_QUERY_DEFINITIONS,
  normalizeModuleInput,
} from '../supabase/functions/_shared/modules.ts';
import { resolvePrice } from '../supabase/functions/_shared/pricing.ts';
import { MemoryStore } from './helpers/memory-store.ts';

describe('módulos CPF.CNPJ API', () => {
  it('publica somente os dez pacotes autorizados com os respectivos IDs', () => {
    expect(CPF_CNPJ_QUERY_DEFINITIONS.map(({ moduleKey, packageId }) => [moduleKey, packageId])).toEqual([
      ['cpf-lookalike', 21],
      ['cpf-f', 3],
      ['cpf-h', 14],
      ['cpf-programas-sociais', 22],
      ['cpf-cns', 24],
      ['cpf-cnh', 29],
      ['cnpj-c', 10],
      ['leilao-plus', 513],
      ['protestos-cartorio-nacional', 303],
      ['credito-completo-pf-cadastro-positivo', 315],
    ]);
    expect(CPF_CNPJ_QUERY_DEFINITIONS.map(({ label }) => label)).toEqual([
      'CPF - Consulta básica',
      'CPF - Endereço completo',
      'CPF - Relacionamentos',
      'CPF - Programas sociais',
      'CPF - Cartão Nacional de Saúde (CNS)',
      'CPF - Carteira de Habilitação (CNH)',
      'CNPJ - Consulta cadastral',
      'Veículo - Histórico de leilão',
      'CPF/CNPJ - Protestos em cartório',
      'CPF - Crédito e Cadastro Positivo',
    ]);
  });

  it('define os 22 módulos APIBrasil, agrupados e com schemas de entrada', () => {
    expect(APIBRASIL_QUERY_DEFINITIONS).toHaveLength(22);
    expect(APIBRASIL_QUERY_DEFINITIONS.map(({ apiType }) => apiType)).toEqual([
      'dados-busca-telefone', 'nacional', 'renainf', 'restricoes-veiculares', 'documento-crlv-ba',
      'cadin-estadual', 'trf-certidao', 'trt-consulta', 'antecedentes-criminais-pf',
      'tse-crimes-eleitorais', 'tse-quitacao-eleitoral', 'tj-certidao',
      'certidao-negativa-de-debitos', 'certidao-negativa-de-debitos-pj',
      'certidao-negativa-cnj', 'stm-certidao', 'cnd-municipal', 'mpf-certidao',
      'ccd-pf', 'ccd-pj', 'bolsa-familia-nis', 'bpc',
    ]);
    expect(APIBRASIL_QUERY_DEFINITIONS.every((definition) => definition.defaultMarginPercent === 25)).toBe(true);
    expect(APIBRASIL_QUERY_DEFINITIONS.find((item) => item.moduleKey === 'veiculo-base-nacional'))
      .toMatchObject({ defaultCostCents: 180, endpoint: '/consulta/veiculos/credits', apiType: 'nacional', group: 'Veículos' });
    expect(APIBRASIL_QUERY_DEFINITIONS.find((item) => item.moduleKey === 'documento-crlv-ba'))
      .toMatchObject({ defaultCostCents: 3000, endpoint: '/consulta/veiculos/credits', group: 'Veículos' });
    expect(APIBRASIL_QUERY_DEFINITIONS.find((item) => item.moduleKey === 'tse-crimes-eleitorais')?.inputFields.map((field) => field.key))
      .toEqual(['cpf', 'nome', 'nome_mae', 'data_nascimento']);
    expect(APIBRASIL_QUERY_DEFINITIONS.find((item) => item.moduleKey === 'certidao-negativa-de-debitos-pj'))
      .toMatchObject({ endpoint: '/consulta/cnpj/credits', apiType: 'certidao-negativa-de-debitos-pj' });
    expect(APIBRASIL_QUERY_DEFINITIONS.find((item) => item.moduleKey === 'trf-certidao')?.inputFields[1])
      .toMatchObject({ key: 'regiao', type: 'trf_region' });
  });

  it('rejeita módulos APIBrasil sem custo de provedor', () => {
    expect(() => normalizeModuleInput({ module_key: 'bpc', cost_cents: 0 })).toThrow('custo da API deve ser maior que zero');
  });

  it('recria CPF F com custo e margem padrão documentados', () => {
    expect(normalizeModuleInput({ module_key: 'cpf-f' })).toMatchObject({
      module_key: 'cpf-f',
      endpoint: '/3',
      cost_cents: 135,
      margin_percent: 40,
    });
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
    for (const definition of [...CPF_CNPJ_QUERY_DEFINITIONS, ...APIBRASIL_QUERY_DEFINITIONS]) {
      await store.insert('api_modules', normalizeModuleInput({
        module_key: definition.moduleKey,
        cost_cents: definition.defaultCostCents,
        margin_percent: definition.defaultMarginPercent,
      }));
    }
    await store.update('api_modules', 'cpf-cns', { active: false }, 'module_key');

    const modules = await activeModules(store);

    expect(modules).toHaveLength(31);
    expect(modules.filter((module) => module.source === 'cpfcnpj' && module.entity === 'PF').map((module) => module.packageId)).toEqual([21, 3, 14, 22, 29, 315]);
    expect(modules.filter((module) => module.source === 'cpfcnpj' && module.entity === 'VEICULO').map((module) => module.packageId)).toEqual([513]);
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

  it('aplica custos e margens individualizados para os dez módulos atuais', async () => {
    const store = new MemoryStore();
    const expected = [
      ['cpf-f', 135, 40, 225],
      ['cpf-programas-sociais', 17, 66, 50],
      ['cpf-h', 23, 61.67, 60],
      ['cpf-cns', 24, 60, 60],
      ['cpf-lookalike', 27, 61.43, 70],
      ['cnpj-c', 36, 60, 90],
      ['cpf-cnh', 50, 58.33, 120],
      ['protestos-cartorio-nacional', 450, 40, 750],
      ['credito-completo-pf-cadastro-positivo', 1390, 30.15, 1990],
      ['leilao-plus', 2390, 27.36, 3290],
    ] as const;

    for (const [moduleKey, costCents, marginPercent, expectedPriceCents] of expected) {
      await store.insert('api_modules', normalizeModuleInput({
        module_key: moduleKey,
        cost_cents: costCents,
        margin_percent: marginPercent,
      }));
      const definition = CPF_CNPJ_QUERY_DEFINITIONS.find((item) => item.moduleKey === moduleKey)!;
      const price = await resolvePrice(store, definition.entity, definition.keyType, definition.mode, moduleKey);
      expect(price).toMatchObject({ costCents, priceCents: expectedPriceCents });
    }
  });

  it('rejeita margens fora do intervalo válido', () => {
    expect(() => normalizeModuleInput({ module_key: 'cpf-h', cost_cents: 23, margin_percent: 0 })).toThrow('Margem de lucro');
    expect(() => normalizeModuleInput({ module_key: 'cpf-h', cost_cents: 23, margin_percent: 100 })).toThrow('Margem de lucro');
    expect(() => normalizeModuleInput({ module_key: 'cpf-h', cost_cents: 23, margin_percent: 99.999 })).toThrow('Margem de lucro');
  });

  it('exige o custo da API em centavos inteiros', () => {
    expect(() => normalizeModuleInput({ module_key: 'cpf-h', cost_cents: 23.5 })).toThrow('Custo em centavos inválido');
  });

  it('oferece as opções estáticas quando ainda não há linhas configuradas', async () => {
    const modules = await activeModules(new MemoryStore());
    expect(modules.filter((module) => module.source === 'cpfcnpj').map((module) => module.packageId)).toEqual([21, 3, 14, 22, 24, 29, 10, 303, 315, 513]);
    expect(modules.filter((module) => module.source === 'apibrasil')).toHaveLength(22);
  });
});
