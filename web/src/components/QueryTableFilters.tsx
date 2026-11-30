import { formatQueryEntity } from '../lib/admin-labels';
import type { QueryTableFilterValues } from '../lib/query-filters';
import type { Query } from '../types';

interface QueryTableFiltersProps {
  queries: Query[];
  values: QueryTableFilterValues;
  onChange: (values: QueryTableFilterValues) => void;
}

const inputClass = 'w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100';

export function QueryTableFilters({ queries, values, onChange }: QueryTableFiltersProps) {
  const entities = [...new Set(queries.map((query) => query.entity))].sort((a, b) =>
    formatQueryEntity(a).localeCompare(formatQueryEntity(b), 'pt-BR'),
  );

  return (
    <div className="grid gap-3 rounded-lg border border-slate-800 bg-slate-900 p-4 sm:grid-cols-3">
      <div>
        <label className="mb-1 block text-xs font-medium text-slate-300" htmlFor="query-search">Buscar</label>
        <input
          id="query-search"
          type="search"
          className={inputClass}
          placeholder="ID, usuário, chave ou provedor"
          value={values.search}
          maxLength={100}
          onChange={(event) => onChange({ ...values, search: event.target.value })}
        />
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-slate-300" htmlFor="query-status-filter">Status</label>
        <select
          id="query-status-filter"
          className={inputClass}
          value={values.status}
          onChange={(event) => onChange({ ...values, status: event.target.value })}
        >
          <option value="">Todos os status</option>
          <option value="pending">Pendente</option>
          <option value="completed">Concluída</option>
          <option value="failed">Falhou</option>
        </select>
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-slate-300" htmlFor="query-entity-filter">Entidade</label>
        <select
          id="query-entity-filter"
          className={inputClass}
          value={values.entity}
          onChange={(event) => onChange({ ...values, entity: event.target.value })}
        >
          <option value="">Todas as entidades</option>
          {entities.map((entity) => (
            <option key={entity} value={entity}>{formatQueryEntity(entity)}</option>
          ))}
        </select>
      </div>
    </div>
  );
}
