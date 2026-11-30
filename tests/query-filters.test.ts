import { describe, expect, it } from 'vitest';
import { filterQueries } from '../web/src/lib/query-filters.ts';
import type { Query } from '../web/src/types.ts';

const queries: Query[] = [
  {
    id: 'query-one',
    user_id: 'user-one',
    entity: 'PF',
    key_type: 'cpf',
    key_hash: null,
    key_masked: '***.123.***-**',
    provider: 'apibrasil',
    status: 'completed',
    cost_cents: 25,
    charged_cents: 100,
    module_key: 'pf-cpf',
    error: null,
    created_at: '2026-11-30T12:00:00Z',
  },
  {
    id: 'query-two',
    user_id: null,
    entity: 'EMPRESA',
    key_type: 'cnpj',
    key_hash: null,
    key_masked: '**.***.***/0001-**',
    provider: 'cpfcnpj',
    status: 'failed',
    cost_cents: 0,
    charged_cents: 0,
    module_key: null,
    error: 'Falha no provedor',
    created_at: '2026-11-29T12:00:00Z',
  },
];

describe('filtros da tabela de consultas', () => {
  it('combina busca, status e entidade sem diferenciar maiúsculas', () => {
    expect(filterQueries(queries, {
      search: 'APIBRASIL',
      status: 'completed',
      entity: 'PF',
    })).toEqual([queries[0]]);
  });

  it('permite buscar valores adicionais como nome e e-mail do usuário', () => {
    expect(filterQueries(
      queries,
      { search: 'ana@example.com', status: '', entity: '' },
      (query) => query.user_id === 'user-one' ? ['Ana', 'ana@example.com'] : [],
    )).toEqual([queries[0]]);
  });
});
