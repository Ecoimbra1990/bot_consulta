import {
  formatProviderName,
  formatQueryEntity,
  formatQueryKeyType,
  formatQueryStatus,
} from './admin-labels';
import type { Query } from '../types';

export interface QueryTableFilterValues {
  search: string;
  status: string;
  entity: string;
}

export function filterQueries(
  queries: Query[],
  filters: QueryTableFilterValues,
  additionalSearchValues: (query: Query) => Array<string | null | undefined> = () => [],
): Query[] {
  const search = filters.search.trim().toLocaleLowerCase();

  return queries.filter((query) => {
    if (filters.status && query.status !== filters.status) {
      return false;
    }
    if (filters.entity && query.entity !== filters.entity) {
      return false;
    }
    if (!search) {
      return true;
    }

    return [
      query.id,
      query.entity,
      formatQueryEntity(query.entity),
      query.key_masked,
      query.key_type,
      formatQueryKeyType(query.key_type),
      query.status,
      formatQueryStatus(query.status),
      query.provider,
      formatProviderName(query.provider),
      query.module_key,
      query.error,
      query.created_at,
      query.user_id,
      String(query.cost_cents),
      String(query.charged_cents ?? ''),
      ...additionalSearchValues(query),
    ].some((value) => value?.toLocaleLowerCase().includes(search));
  });
}
