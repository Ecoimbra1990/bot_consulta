import type { Row, Store } from './types.ts';

export const MODULE_ENTITIES = ['PF', 'EMPRESA', 'TELEFONE', 'VEICULO', 'VEICULO_FROTA'];
export const MODULE_SOURCES = ['verifica-online', 'apibrasil'];

export type QueryMode = 'basic' | 'full';

export interface PublicQueryDefinition {
  moduleKey: string;
  label: string;
  entity: string;
  keyType: string;
  mode: QueryMode;
  menuOrder: number;
}

export const PUBLIC_QUERY_DEFINITIONS: PublicQueryDefinition[] = [
  { moduleKey: 'pf-cpf', label: 'Pessoa física (completa)', entity: 'PF', keyType: 'cpf', mode: 'full', menuOrder: 10 },
  { moduleKey: 'cnpj', label: 'Pessoa jurídica (completa)', entity: 'EMPRESA', keyType: 'cnpj', mode: 'full', menuOrder: 20 },
  { moduleKey: 'placa-completa', label: 'Veículos (completo)', entity: 'VEICULO', keyType: 'placa', mode: 'full', menuOrder: 30 },
  { moduleKey: 'telefone', label: 'Consultar telefone (proprietário)', entity: 'TELEFONE', keyType: 'telefone', mode: 'full', menuOrder: 40 },
];

const PUBLIC_MODULE_KEYS = new Set(PUBLIC_QUERY_DEFINITIONS.map((definition) => definition.moduleKey));

const MODULE_ENDPOINT_DEFAULTS: Record<string, string> = {
  'pf-cpf': '/consulta/cpf/credits',
  cnpj: '/datasets/cnpj_dados_basicos/queries',
  'placa-completa': '/datasets/veicular_completa/queries',
  telefone: '/consulta/cpf-cnpj-pelo-telefone/credits',
};

const PUBLIC_QUERY_PROVIDERS: Record<string, string> = {
  'PF:cpf': 'apibrasil',
  'EMPRESA:cnpj': 'verifica-online',
  'VEICULO:placa': 'verifica-online',
  'TELEFONE:telefone': 'apibrasil',
};

const KEY_TYPES: Record<string, string[]> = {
  PF: ['cpf'],
  EMPRESA: ['cnpj'],
  TELEFONE: ['telefone'],
  VEICULO: ['placa', 'renavam', 'cpf'],
  VEICULO_FROTA: ['cpf'],
};

export interface CatalogModuleDefault {
  entity: string;
  keyType: string;
  mode: QueryMode;
  datasetKey: string;
  serviceName: string;
  menuOrder: number;
}

export const CATALOG_MODULE_DEFAULTS: Record<string, CatalogModuleDefault> = {
  'pf-cpf': { entity: 'PF', keyType: 'cpf', mode: 'full', datasetKey: '', serviceName: 'dados-cadastrais', menuOrder: 10 },
  cnpj: { entity: 'EMPRESA', keyType: 'cnpj', mode: 'full', datasetKey: 'cnpj_dados_basicos', serviceName: 'cnpj_dados_basicos', menuOrder: 20 },
  'placa-completa': { entity: 'VEICULO', keyType: 'placa', mode: 'full', datasetKey: 'veicular_completa', serviceName: 'veicular_completa', menuOrder: 30 },
  telefone: { entity: 'TELEFONE', keyType: 'telefone', mode: 'full', datasetKey: '', serviceName: 'cpf-cnpj-pelo-telefone', menuOrder: 40 },
};

const COMPLETE_SERVICES: Record<string, string[]> = {
  PF: ['cpf-completo', 'dados-cadastrais'],
  EMPRESA: ['cnpj', 'cnpj_dados_basicos', 'cnpj-dados-completos'],
  TELEFONE: ['cpf-cnpj-pelo-telefone', 'busca-cadastral-por-telefone'],
  VEICULO: [
    'veicular-360',
    'veicular_completa',
    'proprietario-atual-v2',
    'csv-renainf-renajud-bin-proprietario',
    'base-estadual',
  ],
  VEICULO_FROTA: ['frota-pf'],
};

const COMPLETE_DATASETS: Record<string, string[]> = {
  EMPRESA: ['cnpj_dados_basicos'],
  VEICULO: ['veicular_completa'],
};

const SERVICE_PREFERENCE = [
  'veicular_completa',
  'veicular-360',
  'proprietario-atual-v2',
  'csv-renainf-renajud-bin-proprietario',
  'base-estadual',
  'dados-cadastrais',
  'cpf-completo',
  'cnpj_dados_basicos',
  'cnpj',
  'cpf-cnpj-pelo-telefone',
  'frota-pf',
];

const MODULE_LABELS: Record<string, string> = Object.fromEntries(
  PUBLIC_QUERY_DEFINITIONS.flatMap((definition) => [
    [`${definition.entity}:${definition.keyType}:basic`, definition.label],
    [`${definition.entity}:${definition.keyType}:full`, definition.label],
  ]),
);

function payloadOf(row: Row): Row {
  return row?.payload_json && typeof row.payload_json === 'object' ? row.payload_json as Row : {};
}

function entityFromModuleKey(moduleKey: string): string {
  if (moduleKey.startsWith('pf')) return 'PF';
  if (moduleKey.startsWith('cnpj')) return 'EMPRESA';
  if (moduleKey.startsWith('telefone')) return 'TELEFONE';
  if (moduleKey.startsWith('placa') || moduleKey.startsWith('renavam')) return 'VEICULO';
  if (moduleKey.startsWith('frota')) return 'VEICULO_FROTA';
  return '';
}

export function publicQueryFor(entityInput: string, keyTypeInput: string, _modeInput?: string): PublicQueryDefinition | null {
  const entity = text(entityInput).toUpperCase();
  const keyType = text(keyTypeInput).toLowerCase();
  return PUBLIC_QUERY_DEFINITIONS.find((definition) => definition.entity === entity && definition.keyType === keyType) ?? null;
}

export function isPublicQuery(entity: string, keyType: string, mode = 'full'): boolean {
  return publicQueryFor(entity, keyType, mode) !== null;
}

export function preferredProviderFor(entity: string, keyType: string): string {
  return PUBLIC_QUERY_PROVIDERS[`${text(entity).toUpperCase()}:${text(keyType).toLowerCase()}`] ?? '';
}

export function isCompleteService(entity: string, service: string): boolean {
  const normalized = service.toLowerCase();
  return Boolean(COMPLETE_SERVICES[entity.toUpperCase()]?.includes(normalized));
}

export function isCompleteDataset(entity: string, dataset: string): boolean {
  const normalized = dataset.toLowerCase();
  return Boolean(COMPLETE_DATASETS[entity.toUpperCase()]?.includes(normalized));
}

export function isCompleteModule(row: Row): boolean {
  const moduleKey = text(row.module_key);
  const entity = text(row.entity).toUpperCase() || entityFromModuleKey(moduleKey);
  const dataset = text(row.dataset_key ?? payloadOf(row).dataset_key);
  const service = text(row.service_name ?? payloadOf(row).service_name);
  return isCompleteDataset(entity, dataset) || isCompleteService(entity, service);
}

export function isPublicModule(row: Row): boolean {
  const moduleKey = text(row.module_key);
  const entity = text(row.entity).toUpperCase() || entityFromModuleKey(moduleKey);
  const keyType = text(row.key_type ?? payloadOf(row).key_type).toLowerCase();
  const mode = text(row.mode ?? payloadOf(row).mode, 'basic').toLowerCase() === 'full' ? 'full' : 'basic';
  return row.active !== false && PUBLIC_MODULE_KEYS.has(moduleKey) && mode === 'full' && isPublicQuery(entity, keyType, mode) && isCompleteModule(row);
}

export function modulePreferenceRank(row: Row): number {
  const entity = text(row.entity).toUpperCase() || entityFromModuleKey(text(row.module_key));
  const keyType = text(row.key_type ?? payloadOf(row).key_type).toLowerCase();
  const preferred = preferredProviderFor(entity, keyType);
  const providerPenalty = preferred && text(row.source).toLowerCase() !== preferred ? 1000 : 0;
  const service = text(row.service_name ?? payloadOf(row).service_name ?? row.dataset_key ?? payloadOf(row).dataset_key).toLowerCase();
  const index = SERVICE_PREFERENCE.indexOf(service);
  return providerPenalty + (index === -1 ? SERVICE_PREFERENCE.length : index);
}

export function moduleLabel(module: { entity: string; keyType: string; mode: string }): string {
  return MODULE_LABELS[`${module.entity}:${module.keyType}:${module.mode}`] ?? 'Consulta completa';
}

function text(value: unknown, fallback = ''): string {
  return value === null || value === undefined ? fallback : String(value).trim();
}

function slugify(value: unknown): string {
  return text(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function datasetSlug(value: unknown): string {
  return text(value)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function endpointPath(value: unknown): string {
  const raw = text(value);
  if (!raw) {
    return '';
  }
  if (raw.startsWith('/')) {
    return raw.replace(/\/+$/, '');
  }
  try {
    return new URL(raw).pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

function datasetFromEndpoint(endpoint: string): string {
  const match = endpoint.match(/^\/datasets\/([a-z0-9_-]+)\/queries$/i);
  return match ? match[1].toLowerCase() : '';
}

function integer(value: unknown, name: string, required = false): number | null {
  if (value === null || value === undefined || value === '') {
    if (required) {
      throw new Error(`${name} é obrigatório`);
    }
    return null;
  }
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`${name} inválido`);
  }
  return parsed;
}

function canonicalModulePayload(payload: Row): Row {
  const requestedKey = slugify(payload.module_key ?? payload.label);
  const definition = PUBLIC_QUERY_DEFINITIONS.find((item) => item.moduleKey === requestedKey);
  if (!definition) {
    throw new Error('Módulo não disponível');
  }
  const defaults = CATALOG_MODULE_DEFAULTS[definition.moduleKey]!;
  return {
    ...payload,
    module_key: definition.moduleKey,
    label: definition.label,
    entity: definition.entity,
    key_type: definition.keyType,
    mode: definition.mode,
    source: preferredProviderFor(definition.entity, definition.keyType),
    dataset_key: defaults.datasetKey,
    service_name: defaults.serviceName,
    endpoint: MODULE_ENDPOINT_DEFAULTS[definition.moduleKey],
  };
}

export function normalizeModuleInput(payload: Row): Row {
  payload = canonicalModulePayload(payload);
  const moduleKey = slugify(payload.module_key ?? payload.label);
  if (!/^[a-z0-9-]{3,50}$/.test(moduleKey)) {
    throw new Error('Chave do módulo inválida');
  }
  const label = text(payload.label, moduleKey);
  const entity = text(payload.entity).toUpperCase();
  const keyType = text(payload.key_type ?? payload.keyType).toLowerCase();
  if (!MODULE_ENTITIES.includes(entity)) {
    throw new Error('Entidade inválida');
  }
  if (!KEY_TYPES[entity].includes(keyType)) {
    throw new Error('Tipo de chave inválido para a entidade');
  }
  const mode = text(payload.mode, 'basic').toLowerCase() === 'full' ? 'full' : 'basic';
  const source = text(payload.source, 'apibrasil').toLowerCase();
  if (!MODULE_SOURCES.includes(source)) {
    throw new Error('Provedor inválido');
  }
  const costCents = integer(payload.cost_cents ?? payload.costCents, 'Custo em centavos', true);
  if (!costCents || costCents <= 0) {
    throw new Error('Custo em centavos deve ser maior que zero');
  }
  let datasetKey = datasetSlug(payload.dataset_key ?? payload.datasetKey);
  if (!datasetKey) {
    datasetKey = datasetFromEndpoint(endpointPath(payload.endpoint)) || defaultDataset(moduleKey, entity, keyType, mode) || '';
  }
  let endpoint = endpointPath(payload.endpoint);
  if (source === 'verifica-online') {
    if (!datasetKey) {
      throw new Error('Dataset da Verifica Online é obrigatório');
    }
    endpoint = `/datasets/${datasetKey}/queries`;
  } else if (!endpoint) {
    throw new Error('Endpoint da APIBrasil é obrigatório');
  }
  const serviceName = text(payload.service_name ?? payload.serviceName, serviceNameDefault(moduleKey, entity, keyType, source, datasetKey));
  const active = payload.active !== false && payload.active !== 'false';
  const menuOrder = integer(payload.menu_order ?? payload.menuOrder, 'Ordem no menu') ?? 100;
  return {
    module_key: moduleKey,
    label,
    entity,
    key_type: keyType,
    mode,
    source,
    dataset_key: source === 'verifica-online' ? datasetKey : datasetKey || null,
    service_name: serviceName || null,
    endpoint,
    cost_cents: costCents,
    active,
    managed_by: 'admin',
    menu_order: menuOrder,
    payload_json: {
      dataset_key: datasetKey || null,
      service_name: serviceName || null,
      entity,
      key_type: keyType,
      mode,
    },
    updated_at: new Date().toISOString(),
  };
}

function defaultDataset(moduleKey: string, entity: string, keyType: string, mode: string): string {
  if (CATALOG_MODULE_DEFAULTS[moduleKey]?.datasetKey) {
    return CATALOG_MODULE_DEFAULTS[moduleKey].datasetKey;
  }
  if (entity === 'EMPRESA' && keyType === 'cnpj') {
    return 'cnpj_dados_basicos';
  }
  if (entity === 'VEICULO' && keyType === 'placa' && mode === 'full') {
    return 'veicular_completa';
  }
  return '';
}

function serviceNameDefault(moduleKey: string, entity: string, keyType: string, source: string, datasetKey = ''): string {
  const configured = CATALOG_MODULE_DEFAULTS[moduleKey]?.serviceName ?? '';
  if (configured) {
    return configured;
  }
  if (entity === 'PF' && keyType === 'cpf') {
    return 'dados-cadastrais';
  }
  if (entity === 'EMPRESA' && keyType === 'cnpj') {
    return source === 'verifica-online' ? 'cnpj_dados_basicos' : 'cnpj';
  }
  if (entity === 'VEICULO' && keyType === 'placa') {
    if (datasetKey === 'consulta_placa') {
      return 'consulta_placa';
    }
    return source === 'verifica-online' ? 'veicular_completa' : 'veicular-360';
  }
  if (entity === 'TELEFONE' && keyType === 'telefone') {
    return 'cpf-cnpj-pelo-telefone';
  }
  return keyType;
}

export interface ActiveModule {
  moduleKey: string;
  label: string;
  entity: string;
  keyType: string;
  mode: 'basic' | 'full';
  source: string;
  datasetKey: string;
  serviceName: string;
  endpoint: string;
  costCents: number;
  menuOrder: number;
}

export async function activeModules(store: Store): Promise<ActiveModule[]> {
  const rows = await store.select('api_modules', { limit: 500 });
  const modules = rows.filter(isPublicModule).map((row): ActiveModule => {
    const entity = text(row.entity).toUpperCase() || entityFromModuleKey(text(row.module_key));
    const keyType = text(row.key_type ?? payloadOf(row).key_type).toLowerCase();
    const definition = publicQueryFor(entity, keyType, text(row.mode, 'basic'))!;
    const defaults = CATALOG_MODULE_DEFAULTS[definition.moduleKey]!;
    return {
      moduleKey: definition.moduleKey,
      label: definition.label,
      entity: definition.entity,
      keyType: definition.keyType,
      mode: definition.mode,
      source: preferredProviderFor(definition.entity, definition.keyType),
      datasetKey: defaults.datasetKey,
      serviceName: defaults.serviceName,
      endpoint: MODULE_ENDPOINT_DEFAULTS[definition.moduleKey] ?? text(row.endpoint),
      costCents: Math.max(0, Number.parseInt(String(row.cost_cents ?? 0), 10) || 0),
      menuOrder: definition.menuOrder,
    };
  });
  const selected = new Map<string, { module: ActiveModule; rank: number }>();
  for (const module of modules) {
    const rank = modulePreferenceRank(rows.find((row) => String(row.module_key) === module.moduleKey) ?? {});
    const key = `${module.entity}:${module.keyType}`;
    const current = selected.get(key);
    if (!current || rank < current.rank || (rank === current.rank && module.menuOrder < current.module.menuOrder)) {
      selected.set(key, { module, rank });
    }
  }
  return [...selected.values()]
    .map((entry) => entry.module)
    .sort((left, right) => left.menuOrder - right.menuOrder);
}
