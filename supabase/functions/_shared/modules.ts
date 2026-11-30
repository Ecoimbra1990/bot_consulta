import type { Row, Store } from './types.ts';

export type QueryMode = 'basic' | 'full';

export interface PublicQueryDefinition {
  moduleKey: string;
  label: string;
  entity: string;
  keyType: string;
  mode: QueryMode;
  packageId: number;
  menuOrder: number;
}

export const PUBLIC_QUERY_DEFINITIONS: PublicQueryDefinition[] = [
  { moduleKey: 'cpf-lookalike', label: 'CPF - Consulta básica', entity: 'PF', keyType: 'cpf', mode: 'full', packageId: 21, menuOrder: 10 },
  { moduleKey: 'cpf-h', label: 'CPF - Relacionamentos', entity: 'PF', keyType: 'cpf', mode: 'full', packageId: 14, menuOrder: 20 },
  { moduleKey: 'cpf-programas-sociais', label: 'CPF - Programas sociais', entity: 'PF', keyType: 'cpf', mode: 'full', packageId: 22, menuOrder: 30 },
  { moduleKey: 'cpf-cns', label: 'CPF - Cartão Nacional de Saúde (CNS)', entity: 'PF', keyType: 'cpf', mode: 'full', packageId: 24, menuOrder: 40 },
  { moduleKey: 'cpf-cnh', label: 'CPF - Carteira de Habilitação (CNH)', entity: 'PF', keyType: 'cpf', mode: 'full', packageId: 29, menuOrder: 50 },
  { moduleKey: 'cnpj-c', label: 'CNPJ - Consulta cadastral', entity: 'EMPRESA', keyType: 'cnpj', mode: 'full', packageId: 10, menuOrder: 60 },
  { moduleKey: 'bin-nacional-completa', label: 'Veículo - Dados completos pela placa', entity: 'VEICULO', keyType: 'placa', mode: 'full', packageId: 503, menuOrder: 70 },
  { moduleKey: 'leilao-plus', label: 'Veículo - Histórico de leilão', entity: 'VEICULO', keyType: 'placa', mode: 'full', packageId: 513, menuOrder: 80 },
  { moduleKey: 'protestos-cartorio-nacional', label: 'CPF/CNPJ - Protestos em cartório', entity: 'DOCUMENTO', keyType: 'cpf_cnpj', mode: 'full', packageId: 303, menuOrder: 90 },
  { moduleKey: 'credito-completo-pf-cadastro-positivo', label: 'CPF - Crédito e Cadastro Positivo', entity: 'PF', keyType: 'cpf', mode: 'full', packageId: 315, menuOrder: 100 },
];

export const ASYNC_QUERY_PACKAGE_IDS = new Set([
  ...Array.from({ length: 41 }, (_, index) => index + 300),
  400,
  401,
  ...Array.from({ length: 16 }, (_, index) => index + 500),
]);

const PUBLIC_MODULES = new Map(PUBLIC_QUERY_DEFINITIONS.map((definition) => [definition.moduleKey, definition]));
const DEFAULT_MODULE_KEYS: Record<string, string> = {
  'PF:cpf': 'cpf-lookalike',
  'EMPRESA:cnpj': 'cnpj-c',
  'VEICULO:placa': 'bin-nacional-completa',
  'DOCUMENTO:cpf_cnpj': 'protestos-cartorio-nacional',
};

function text(value: unknown, fallback = ''): string {
  return value === null || value === undefined ? fallback : String(value).trim();
}

function payloadOf(row: Row): Row {
  return row?.payload_json && typeof row.payload_json === 'object' ? row.payload_json as Row : {};
}

export function publicQueryFor(
  entityInput: string,
  keyTypeInput: string,
  _modeInput?: string,
  moduleKeyInput?: string,
): PublicQueryDefinition | null {
  const entity = text(entityInput).toUpperCase();
  const keyType = text(keyTypeInput).toLowerCase();
  if (moduleKeyInput) {
    const definition = PUBLIC_MODULES.get(text(moduleKeyInput));
    return definition?.entity === entity && definition.keyType === keyType ? definition : null;
  }
  const moduleKey = DEFAULT_MODULE_KEYS[`${entity}:${keyType}`];
  return moduleKey ? PUBLIC_MODULES.get(moduleKey) ?? null : null;
}

export function isCompleteModule(row: Row): boolean {
  return PUBLIC_MODULES.has(text(row.module_key));
}

export function isPublicModule(row: Row): boolean {
  const definition = PUBLIC_MODULES.get(text(row.module_key));
  if (!definition || row.active === false) {
    return false;
  }
  const entity = text(row.entity ?? payloadOf(row).entity, definition.entity).toUpperCase();
  const keyType = text(row.key_type ?? payloadOf(row).key_type, definition.keyType).toLowerCase();
  const mode = text(row.mode ?? payloadOf(row).mode, 'full').toLowerCase();
  return entity === definition.entity
    && keyType === definition.keyType
    && mode === 'full'
    && text(row.source, 'cpfcnpj').toLowerCase() === 'cpfcnpj';
}

function slugify(value: unknown): string {
  return text(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function integer(value: unknown, name: string, required = false): number | null {
  if (value === null || value === undefined || value === '') {
    if (required) {
      throw new Error(`${name} é obrigatório`);
    }
    return null;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`${name} inválido`);
  }
  return parsed;
}

function percentage(value: unknown, name: string): number {
  const parsed = Number(value);
  const rounded = Math.round(parsed * 100) / 100;
  if (!Number.isFinite(parsed) || rounded <= 0 || rounded >= 100) {
    throw new Error(`${name} deve ser maior que 0 e menor que 100`);
  }
  return rounded;
}

export function normalizeModuleInput(payload: Row): Row {
  const moduleKey = slugify(payload.module_key ?? payload.label);
  const definition = PUBLIC_MODULES.get(moduleKey);
  if (!definition) {
    throw new Error('Módulo não disponível');
  }
  const costCents = integer(payload.cost_cents ?? payload.costCents, 'Custo em centavos', true)!;
  const marginPercent = percentage(payload.margin_percent ?? payload.marginPercent ?? 50, 'Margem de lucro');
  return {
    module_key: definition.moduleKey,
    label: definition.label,
    entity: definition.entity,
    key_type: definition.keyType,
    mode: definition.mode,
    source: 'cpfcnpj',
    dataset_key: null,
    service_name: String(definition.packageId),
    endpoint: `/${definition.packageId}`,
    cost_cents: costCents,
    margin_percent: marginPercent,
    active: payload.active !== false && payload.active !== 'false',
    managed_by: 'admin',
    menu_order: definition.menuOrder,
    payload_json: {
      entity: definition.entity,
      key_type: definition.keyType,
      mode: definition.mode,
      package_id: definition.packageId,
    },
    updated_at: new Date().toISOString(),
  };
}

export interface ActiveModule extends PublicQueryDefinition {
  source: 'cpfcnpj';
  endpoint: string;
  costCents: number;
}

export async function activeModules(store: Store): Promise<ActiveModule[]> {
  const rows = await store.select('api_modules', { limit: 500 });
  const byKey = new Map(rows.map((row) => [String(row.module_key), row]));
  return PUBLIC_QUERY_DEFINITIONS
    .filter((definition) => {
      if (rows.length === 0) {
        return true;
      }
      const row = byKey.get(definition.moduleKey);
      return Boolean(row && isPublicModule(row));
    })
    .map((definition) => {
      const row = byKey.get(definition.moduleKey);
      return {
        ...definition,
        source: 'cpfcnpj',
        endpoint: `/${definition.packageId}`,
        costCents: Math.max(0, Number.parseInt(String(row?.cost_cents ?? 0), 10) || 0),
      };
    });
}
