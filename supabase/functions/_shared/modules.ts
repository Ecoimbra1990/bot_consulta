import type { Row, Store } from './types.ts';

export type QueryMode = 'basic' | 'full';
export type ProviderName = 'cpfcnpj' | 'apibrasil';
export type InputType = 'cpf' | 'cnpj' | 'cpf_cnpj' | 'plate' | 'renavam' | 'phone' | 'nis' | 'uf' | 'trf_region' | 'date' | 'text' | 'choice' | 'municipality';

export interface QueryInputOption {
  label: string;
  value: string;
}

export interface QueryInputField {
  key: string;
  label: string;
  type: InputType;
  optional?: boolean;
  options?: QueryInputOption[];
}

export interface PublicQueryDefinition {
  moduleKey: string;
  label: string;
  entity: string;
  keyType: string;
  mode: QueryMode;
  provider: ProviderName;
  endpoint: string;
  serviceName: string;
  group: string;
  groupOrder: number;
  menuOrder: number;
  inputFields: QueryInputField[];
  packageId?: number;
  apiType?: string;
  defaultCostCents: number;
  defaultMarginPercent: number;
}

const cpf = (key = 'cpf'): QueryInputField => ({ key, label: 'CPF', type: 'cpf' });
const cnpj = (key = 'cnpj'): QueryInputField => ({ key, label: 'CNPJ', type: 'cnpj' });
const document = (): QueryInputField => ({ key: 'documento', label: 'CPF ou CNPJ', type: 'cpf_cnpj' });
const plate = (): QueryInputField => ({ key: 'placa', label: 'Placa', type: 'plate' });
const renavam = (): QueryInputField => ({ key: 'renavam', label: 'RENAVAM', type: 'renavam' });
const uf = (): QueryInputField => ({ key: 'uf', label: 'Estado (UF)', type: 'uf' });
const trfRegion = (): QueryInputField => ({ key: 'regiao', label: 'Região do TRF (1 a 6)', type: 'trf_region' });
const textField = (key: string, label: string): QueryInputField => ({ key, label, type: 'text' });
const certificateType = (options: QueryInputOption[]): QueryInputField => ({
  key: 'tipo_certidao',
  label: 'Tipo de certidão',
  type: 'choice',
  options,
});
const municipality = (): QueryInputField => ({ key: 'municipio', label: 'Município (cidade-UF)', type: 'municipality' });
const dateField = (key: string, label: string, optional = false): QueryInputField => ({ key, label, type: 'date', optional });

const cpfcnpj = (definition: Omit<PublicQueryDefinition, 'provider' | 'group' | 'groupOrder' | 'inputFields' | 'endpoint' | 'serviceName' | 'defaultCostCents' | 'defaultMarginPercent'> & { cost: number; margin: number }): PublicQueryDefinition => {
  const { cost, margin, ...query } = definition;
  return {
    ...query,
    provider: 'cpfcnpj',
    group: definition.entity === 'VEICULO' ? 'Veículos' : 'CPF, CNPJ e crédito',
    groupOrder: definition.entity === 'VEICULO' ? 20 : 10,
    inputFields: [{
      key: definition.keyType,
      label: definition.keyType === 'cnpj' ? 'CNPJ' : definition.keyType === 'cpf_cnpj' ? 'CPF ou CNPJ' : definition.keyType === 'placa' ? 'Placa' : 'CPF',
      type: definition.keyType === 'cnpj' ? 'cnpj' : definition.keyType === 'cpf_cnpj' ? 'cpf_cnpj' : definition.keyType === 'placa' ? 'plate' : 'cpf',
    }],
    endpoint: `/${definition.packageId}`,
    serviceName: String(definition.packageId),
    defaultCostCents: cost,
    defaultMarginPercent: margin,
  };
};

const apiBrasil = (
  definition: Omit<PublicQueryDefinition, 'provider' | 'defaultCostCents' | 'defaultMarginPercent' | 'serviceName'> & {
    apiType: string;
    cost: number;
  },
): PublicQueryDefinition => {
  const { cost, ...query } = definition;
  return {
    ...query,
    provider: 'apibrasil',
    serviceName: definition.apiType,
    defaultCostCents: cost,
    defaultMarginPercent: 25,
  };
};

export const CPF_CNPJ_QUERY_DEFINITIONS: PublicQueryDefinition[] = [
  cpfcnpj({ moduleKey: 'cpf-lookalike', label: 'CPF - Consulta básica', entity: 'PF', keyType: 'cpf', mode: 'full', packageId: 21, menuOrder: 10, cost: 27, margin: 61.43 }),
  cpfcnpj({ moduleKey: 'cpf-f', label: 'CPF - Endereço completo', entity: 'PF', keyType: 'cpf', mode: 'full', packageId: 3, menuOrder: 15, cost: 135, margin: 40 }),
  cpfcnpj({ moduleKey: 'cpf-h', label: 'CPF - Relacionamentos', entity: 'PF', keyType: 'cpf', mode: 'full', packageId: 14, menuOrder: 20, cost: 23, margin: 61.67 }),
  cpfcnpj({ moduleKey: 'cpf-programas-sociais', label: 'CPF - Programas sociais', entity: 'PF', keyType: 'cpf', mode: 'full', packageId: 22, menuOrder: 30, cost: 17, margin: 66 }),
  cpfcnpj({ moduleKey: 'cpf-cns', label: 'CPF - Cartão Nacional de Saúde (CNS)', entity: 'PF', keyType: 'cpf', mode: 'full', packageId: 24, menuOrder: 40, cost: 24, margin: 60 }),
  cpfcnpj({ moduleKey: 'cpf-cnh', label: 'CPF - Carteira de Habilitação (CNH)', entity: 'PF', keyType: 'cpf', mode: 'full', packageId: 29, menuOrder: 50, cost: 50, margin: 58.33 }),
  cpfcnpj({ moduleKey: 'cnpj-c', label: 'CNPJ - Consulta cadastral', entity: 'EMPRESA', keyType: 'cnpj', mode: 'full', packageId: 10, menuOrder: 60, cost: 36, margin: 60 }),
  cpfcnpj({ moduleKey: 'leilao-plus', label: 'Veículo - Histórico de leilão', entity: 'VEICULO', keyType: 'placa', mode: 'full', packageId: 513, menuOrder: 80, cost: 2390, margin: 27.36 }),
  cpfcnpj({ moduleKey: 'protestos-cartorio-nacional', label: 'CPF/CNPJ - Protestos em cartório', entity: 'DOCUMENTO', keyType: 'cpf_cnpj', mode: 'full', packageId: 303, menuOrder: 90, cost: 450, margin: 40 }),
  cpfcnpj({ moduleKey: 'credito-completo-pf-cadastro-positivo', label: 'CPF - Crédito e Cadastro Positivo', entity: 'PF', keyType: 'cpf', mode: 'full', packageId: 315, menuOrder: 100, cost: 1390, margin: 30.15 }),
];

export const APIBRASIL_QUERY_DEFINITIONS: PublicQueryDefinition[] = [
  apiBrasil({ moduleKey: 'dados-busca-telefone', label: 'Telefone - Busca cadastral', entity: 'TELEFONE', keyType: 'telefone', mode: 'full', endpoint: '/consulta/dados-busca-telefone/credits', apiType: 'dados-busca-telefone', group: 'CPF, CNPJ e telefone', groupOrder: 10, menuOrder: 110, inputFields: [{ key: 'telefone', label: 'Telefone com DDD', type: 'phone' }], cost: 440 }),
  apiBrasil({ moduleKey: 'veiculo-base-nacional', label: 'Veículo - Base Nacional', entity: 'VEICULO', keyType: 'placa', mode: 'full', endpoint: '/consulta/veiculos/credits', apiType: 'nacional', group: 'Veículos', groupOrder: 20, menuOrder: 115, inputFields: [plate()], cost: 180 }),
  apiBrasil({ moduleKey: 'multas-renainf', label: 'Veículo - Multas RENAINF', entity: 'VEICULO', keyType: 'placa', mode: 'full', endpoint: '/consulta/veiculos/credits', apiType: 'renainf', group: 'Veículos', groupOrder: 20, menuOrder: 120, inputFields: [plate()], cost: 345 }),
  apiBrasil({ moduleKey: 'restricoes-veiculares', label: 'Veículo - Restrições veiculares', entity: 'VEICULO', keyType: 'placa', mode: 'full', endpoint: '/consulta/veiculos/credits', apiType: 'restricoes-veiculares', group: 'Veículos', groupOrder: 20, menuOrder: 130, inputFields: [plate()], cost: 429 }),
  apiBrasil({ moduleKey: 'documento-crlv-ba', label: 'Veículo - CRLV da Bahia em PDF', entity: 'VEICULO', keyType: 'placa', mode: 'full', endpoint: '/consulta/veiculos/credits', apiType: 'documento-crlv-ba', group: 'Veículos', groupOrder: 20, menuOrder: 140, inputFields: [plate(), renavam(), cpf()], cost: 3000 }),
  apiBrasil({ moduleKey: 'cadin-estadual', label: 'CADIN Estadual de Inadimplentes', entity: 'DOCUMENTO', keyType: 'cpf_cnpj', mode: 'full', endpoint: '/consulta/cpf/credits', apiType: 'cadin-estadual', group: 'Certidões estaduais e municipais', groupOrder: 40, menuOrder: 150, inputFields: [document(), uf()], cost: 79 }),
  apiBrasil({ moduleKey: 'trf-certidao', label: 'Certidão da Justiça Federal (TRF)', entity: 'DOCUMENTO', keyType: 'cpf_cnpj', mode: 'full', endpoint: '/consulta/cpf/credits', apiType: 'trf-certidao', group: 'Certidões federais', groupOrder: 30, menuOrder: 160, inputFields: [document(), trfRegion(), certificateType([
    { label: 'Cível', value: 'civel' },
    { label: 'Criminal', value: 'criminal' },
    { label: 'Fins eleitorais', value: 'eleitoral' },
  ])], cost: 79 }),
  apiBrasil({ moduleKey: 'trt-consulta', label: 'Certidão de Ações Trabalhistas (TRT)', entity: 'DOCUMENTO', keyType: 'cpf_cnpj', mode: 'full', endpoint: '/consulta/cpf/credits', apiType: 'trt-consulta', group: 'Certidões estaduais e municipais', groupOrder: 40, menuOrder: 170, inputFields: [document(), uf()], cost: 139 }),
  apiBrasil({ moduleKey: 'pf-antecedentes', label: 'Certidão de Antecedentes da Polícia Federal', entity: 'PF', keyType: 'cpf', mode: 'full', endpoint: '/consulta/cpf/credits', apiType: 'antecedentes-criminais-pf', group: 'Certidões federais', groupOrder: 30, menuOrder: 180, inputFields: [cpf()], cost: 79 }),
  apiBrasil({ moduleKey: 'tse-crimes-eleitorais', label: 'Certidão de Crimes Eleitorais', entity: 'PF', keyType: 'cpf', mode: 'full', endpoint: '/consulta/cpf/credits', apiType: 'tse-crimes-eleitorais', group: 'Certidões eleitorais', groupOrder: 50, menuOrder: 190, inputFields: [cpf(), textField('nome', 'Nome completo'), textField('nome_mae', 'Nome da mãe'), dateField('data_nascimento', 'Data de nascimento')], cost: 79 }),
  apiBrasil({ moduleKey: 'tse-quitacao-eleitoral', label: 'Certidão de Quitação Eleitoral', entity: 'PF', keyType: 'cpf', mode: 'full', endpoint: '/consulta/cpf/credits', apiType: 'tse-quitacao-eleitoral', group: 'Certidões eleitorais', groupOrder: 50, menuOrder: 200, inputFields: [cpf(), textField('nome', 'Nome completo'), textField('nome_mae', 'Nome da mãe'), dateField('data_nascimento', 'Data de nascimento')], cost: 79 }),
  apiBrasil({ moduleKey: 'tj-certidao', label: 'Certidão dos Tribunais de Justiça', entity: 'DOCUMENTO', keyType: 'cpf_cnpj', mode: 'full', endpoint: '/consulta/cpf/credits', apiType: 'tj-certidao', group: 'Certidões estaduais e municipais', groupOrder: 40, menuOrder: 210, inputFields: [document(), uf(), certificateType([
    { label: 'Cível', value: 'civel' },
    { label: 'Criminal', value: 'criminal' },
    { label: 'Fiscal', value: 'fiscal' },
    { label: 'Fins eleitorais', value: 'eleitoral' },
    { label: 'Falência', value: 'falencia' },
    { label: 'Família', value: 'familia' },
    { label: 'Militar', value: 'militar' },
  ])], cost: 79 }),
  apiBrasil({ moduleKey: 'certidao-negativa-de-debitos', label: 'Certidão Estadual PF', entity: 'PF', keyType: 'cpf', mode: 'full', endpoint: '/consulta/cpf/credits', apiType: 'certidao-negativa-de-debitos', group: 'Certidões estaduais e municipais', groupOrder: 40, menuOrder: 220, inputFields: [cpf(), uf()], cost: 180 }),
  apiBrasil({ moduleKey: 'certidao-negativa-de-debitos-pj', label: 'Certidão Estadual PJ', entity: 'EMPRESA', keyType: 'cnpj', mode: 'full', endpoint: '/consulta/cnpj/credits', apiType: 'certidao-negativa-de-debitos-pj', group: 'Certidões estaduais e municipais', groupOrder: 40, menuOrder: 230, inputFields: [cnpj(), uf()], cost: 180 }),
  apiBrasil({ moduleKey: 'certidao-negativa-cnj', label: 'Certidão Negativa CNJ PF', entity: 'PF', keyType: 'cpf', mode: 'full', endpoint: '/consulta/cpf/credits', apiType: 'certidao-negativa-cnj', group: 'Certidões federais', groupOrder: 30, menuOrder: 240, inputFields: [cpf()], cost: 154 }),
  apiBrasil({ moduleKey: 'stm-certidao', label: 'Certidão Negativa da Justiça Militar da União', entity: 'PF', keyType: 'cpf', mode: 'full', endpoint: '/consulta/cpf/credits', apiType: 'stm-certidao', group: 'Certidões federais', groupOrder: 30, menuOrder: 250, inputFields: [cpf()], cost: 79 }),
  apiBrasil({ moduleKey: 'cnd-municipal', label: 'Certidão Negativa de Débitos Municipais', entity: 'DOCUMENTO', keyType: 'cpf_cnpj', mode: 'full', endpoint: '/consulta/cpf/credits', apiType: 'cnd-municipal', group: 'Certidões estaduais e municipais', groupOrder: 40, menuOrder: 260, inputFields: [document(), municipality()], cost: 79 }),
  apiBrasil({ moduleKey: 'mpf-certidao', label: 'Certidão Negativa do Ministério Público Federal', entity: 'DOCUMENTO', keyType: 'cpf_cnpj', mode: 'full', endpoint: '/consulta/cpf/credits', apiType: 'mpf-certidao', group: 'Certidões federais', groupOrder: 30, menuOrder: 270, inputFields: [document()], cost: 79 }),
  apiBrasil({ moduleKey: 'ccd-pf', label: 'Certidão Conjunta de Débitos Federais (PF)', entity: 'PF', keyType: 'cpf', mode: 'full', endpoint: '/consulta/cpf/credits', apiType: 'ccd-pf', group: 'Certidões federais', groupOrder: 30, menuOrder: 280, inputFields: [cpf(), dateField('data_nascimento', 'Data de nascimento', true)], cost: 95 }),
  apiBrasil({ moduleKey: 'ccd-pj', label: 'Certidão Conjunta de Débitos PJ', entity: 'EMPRESA', keyType: 'cnpj', mode: 'full', endpoint: '/consulta/cnpj/credits', apiType: 'ccd-pj', group: 'Certidões federais', groupOrder: 30, menuOrder: 290, inputFields: [cnpj()], cost: 192 }),
  apiBrasil({ moduleKey: 'bolsa-familia-nis', label: 'Parcelas do Bolsa Família por NIS', entity: 'NIS', keyType: 'nis', mode: 'full', endpoint: '/consulta/cpf/credits', apiType: 'bolsa-familia-nis', group: 'Benefícios sociais', groupOrder: 60, menuOrder: 300, inputFields: [{ key: 'nis', label: 'NIS', type: 'nis' }], cost: 79 }),
  apiBrasil({ moduleKey: 'bpc', label: 'Parcelas do BPC - Benefício Assistencial', entity: 'PF', keyType: 'cpf', mode: 'full', endpoint: '/consulta/cpf/credits', apiType: 'bpc', group: 'Benefícios sociais', groupOrder: 60, menuOrder: 310, inputFields: [cpf()], cost: 79 }),
];

export const PUBLIC_QUERY_DEFINITIONS = [...CPF_CNPJ_QUERY_DEFINITIONS, ...APIBRASIL_QUERY_DEFINITIONS];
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
  'VEICULO:placa': 'veiculo-base-nacional',
  'DOCUMENTO:cpf_cnpj': 'protestos-cartorio-nacional',
  'TELEFONE:telefone': 'dados-busca-telefone',
};

const ALLOWED_GROUPS = new Set(PUBLIC_QUERY_DEFINITIONS.map((definition) => definition.group));
const GROUP_ORDERS = new Map(PUBLIC_QUERY_DEFINITIONS.map((definition) => [definition.group, definition.groupOrder]));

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

export function moduleDefinition(moduleKey: string): PublicQueryDefinition | null {
  return PUBLIC_MODULES.get(text(moduleKey)) ?? null;
}

export function isAsyncQuery(definition: PublicQueryDefinition): boolean {
  return definition.provider === 'apibrasil'
    || (definition.packageId !== undefined && ASYNC_QUERY_PACKAGE_IDS.has(definition.packageId));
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
    && text(row.source, definition.provider).toLowerCase() === definition.provider;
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
  const costCents = integer(payload.cost_cents ?? payload.costCents ?? definition.defaultCostCents, 'Custo em centavos', true)!;
  if (definition.provider === 'apibrasil' && costCents === 0) {
    throw new Error('O custo da API deve ser maior que zero para módulos APIBrasil');
  }
  const defaultMargin = definition.provider === 'apibrasil' || definition.moduleKey === 'cpf-f'
    ? definition.defaultMarginPercent
    : 50;
  const marginPercent = percentage(payload.margin_percent ?? payload.marginPercent ?? defaultMargin, 'Margem de lucro');
  const group = text(payload.category ?? payload.group, definition.group);
  if (!ALLOWED_GROUPS.has(group)) {
    throw new Error('Grupo do módulo inválido');
  }
  const menuOrder = integer(payload.menu_order ?? definition.menuOrder, 'Ordem do menu', true)!;
  if (menuOrder > 10_000) {
    throw new Error('Ordem do menu inválida');
  }
  const label = text(payload.label, definition.label);
  if (!label || label.length > 100) {
    throw new Error('Nome do módulo inválido');
  }
  return {
    module_key: definition.moduleKey,
    label,
    category: group,
    entity: definition.entity,
    key_type: definition.keyType,
    mode: definition.mode,
    source: definition.provider,
    dataset_key: null,
    service_name: definition.serviceName,
    endpoint: definition.endpoint,
    cost_cents: costCents,
    margin_percent: marginPercent,
    active: payload.active !== false && payload.active !== 'false',
    managed_by: 'admin',
    menu_order: menuOrder,
    payload_json: {
      provider: definition.provider,
      entity: definition.entity,
      key_type: definition.keyType,
      mode: definition.mode,
      package_id: definition.packageId ?? null,
      api_type: definition.apiType ?? null,
      input_fields: definition.inputFields,
      group,
    },
    updated_at: new Date().toISOString(),
  };
}

export interface ActiveModule extends PublicQueryDefinition {
  source: ProviderName;
  costCents: number;
  marginPercent: number;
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
      const group = text(row?.category, definition.group);
      return {
        ...definition,
        label: text(row?.label, definition.label),
        source: definition.provider,
        group,
        groupOrder: GROUP_ORDERS.get(group) ?? definition.groupOrder,
        menuOrder: Number(row?.menu_order ?? definition.menuOrder),
        costCents: Math.max(0, Number.parseInt(String(row?.cost_cents ?? definition.defaultCostCents), 10) || 0),
        marginPercent: Number(row?.margin_percent ?? definition.defaultMarginPercent),
      };
    })
    .sort((left, right) => left.groupOrder - right.groupOrder || left.menuOrder - right.menuOrder);
}

export async function availableModuleDefinitions(store: Store): Promise<PublicQueryDefinition[]> {
  const rows = await store.select('api_modules', { limit: 500 });
  const configured = new Set(rows.map((row) => String(row.module_key)));
  return PUBLIC_QUERY_DEFINITIONS.filter((definition) => !configured.has(definition.moduleKey));
}
