import { Bot, InlineKeyboard, InputFile, Keyboard, webhookCallback } from 'npm:grammy@^1.38.0';
import type { Context } from 'npm:grammy@^1.38.0';
import { logAction } from '../_shared/audit.ts';
import { bootstrap, createPixTopup } from '../_shared/billing.ts';
import { config, validateRuntime } from '../_shared/env.ts';
import { acceptConsent, exportUserData, hasConsent, requestDeletion } from '../_shared/dsr.ts';
import { activeModules, type ActiveModule } from '../_shared/modules.ts';
import { normalizeFleetVehicle, vehicleRenavam } from '../_shared/normalize.ts';
import { formatMoney, priceTable, resolvePrice, WELCOME_BONUS_CENTS } from '../_shared/pricing.ts';
import { PermissionError, runQuery } from '../_shared/queries.ts';
import { createStore } from '../_shared/store.ts';
import { findWalletUserByTelegram, resolveOrCreateWalletUser } from '../_shared/telegram-users.ts';
import type { Row } from '../_shared/types.ts';
import { getWalletBalance, grantWelcomeBonus, InsufficientBalanceError, walletHistory } from '../_shared/wallet.ts';
import { isValidCnpj, isValidCpf, isValidPhone, isValidPlate, isValidRenavam, normalizePhone, normalizePlate, onlyDigits } from '../_shared/validators.ts';

validateRuntime();

const store = createStore();
const bot = new Bot(config.telegram.token || 'invalid-token');

function kbHomeReply(): Keyboard {
  return new Keyboard()
    .text('Meu Saldo')
    .text('Adicionar PIX')
    .row()
    .text('Tabela de Preços')
    .text('Histórico')
    .row()
    .text('Nova consulta')
    .resized(false)
    .persistent(true);
}

async function kbMain(): Promise<InlineKeyboard> {
  const modules = await activeModules(store);
  const keyboard = new InlineKeyboard();
  if (modules.length === 0) {
    keyboard
      .text('Pessoa Física (CPF)', 'pf:cpf')
      .row()
      .text('Veículo (placa completa)', 'veh:placa')
      .row()
      .text('Veículo (Renavam + CPF)', 'veh:renavam')
      .row()
      .text('Veículo (CPF atrelado, completo)', 'veh:cpf')
      .row()
      .text('Telefone', 'phone:start')
      .row()
      .text('Empresa (CNPJ)', 'company:cnpj')
      .row();
  } else {
    for (const module of modules) {
      keyboard.text(module.label.slice(0, 55), `module:${module.moduleKey}`).row();
    }
  }
  return keyboard
    .text('Adicionar PIX', 'wallet:add')
    .row()
    .text('Minha conta', 'account');
}

async function kbPackages(): Promise<InlineKeyboard> {
  const plans = await store.select('plans', { eq: { active: true }, order: { column: 'price_cents', ascending: true }, limit: 10 });
  const keyboard = new InlineKeyboard();
  for (const plan of plans.filter((item) => String(item.kind ?? 'package') !== 'legacy')) {
    keyboard.text(
      `${plan.name ?? 'Pacote'} — ${formatMoney(Number(plan.price_cents ?? 0))} → ${formatMoney(Number(plan.credit_cents ?? plan.price_cents ?? 0))}`,
      `package:${plan.id}`,
    ).row();
  }
  return keyboard.text('Voltar', 'home');
}

function kbVehicleMode(): InlineKeyboard {
  return new InlineKeyboard()
    .text('Consultar dados completos', 'vehmode:full')
    .row()
    .text('Voltar', 'home');
}

function modulePrompt(module: ActiveModule): string {
  if (module.entity === 'PF') {
    return `Informe o CPF para ${module.label}:`;
  }
  if (module.entity === 'EMPRESA') {
    return `Informe o CNPJ para ${module.label}:`;
  }
  if (module.entity === 'TELEFONE') {
    return `Informe o telefone com DDD para ${module.label}:`;
  }
  if (module.keyType === 'renavam') {
    return `Informe o Renavam e o CPF do proprietário para ${module.label} (exemplo: 12345678901 52998224725):`;
  }
  if (module.keyType === 'cpf') {
    return `Informe o CPF atrelado ao veículo para ${module.label}:`;
  }
  return `Informe a placa para ${module.label}:`;
}

function kbConsent(): InlineKeyboard {
  return new InlineKeyboard().text('Aceitar termos', 'consent:accept');
}

function kbQuery(queryId: string): InlineKeyboard {
  return new InlineKeyboard()
    .text('Detalhes completos', `detail:${queryId}:0`)
    .row()
    .text('Nova consulta', 'home');
}

function sessionKey(chatId: number, userId: number): string {
  return `${chatId}:${userId}`;
}

async function readState(key: string): Promise<{ state: string; data: Row }> {
  const row = await store.selectById('bot_sessions', key);
  return { state: String(row?.state ?? ''), data: (row?.data as Row) ?? {} };
}

async function writeState(key: string, telegramId: number, state: string, data: Row): Promise<void> {
  await store.upsert('bot_sessions', {
    id: key,
    telegram_id: telegramId,
    state,
    data,
    updated_at: new Date().toISOString(),
  });
}

async function clearState(key: string): Promise<void> {
  await store.remove('bot_sessions', key);
}

async function getOrCreateUser(tgUser: { id: number; username?: string; first_name: string; last_name?: string }): Promise<Row> {
  return resolveOrCreateWalletUser(store, tgUser);
}

async function ensureAccess(tgUser: { id: number }): Promise<{ ok: boolean; message: string; user: Row | null }> {
  const user = await findWalletUserByTelegram(store, tgUser.id);
  if (!user) {
    return { ok: false, message: 'Usuário não cadastrado. Use /start.', user: null };
  }
  if (!(await hasConsent(store, user))) {
    return { ok: false, message: 'É necessário aceitar os termos de privacidade. Use /start.', user };
  }
  if (user.status === 'blocked') {
    return { ok: false, message: 'Acesso bloqueado. Procure o administrador.', user };
  }
  return { ok: true, message: '', user };
}

function homeText(balanceCents: number): string {
  return [
    `Saldo: ${formatMoney(balanceCents)}`,
    '',
    'Escolha uma consulta ou use o menu inferior.',
  ].join('\n');
}

function signedCents(cents: number): string {
  return `${cents >= 0 ? '+' : '-'} ${formatMoney(Math.abs(cents))}`;
}

interface Detection {
  state: string;
  data: Row;
  keyboard?: InlineKeyboard;
  message: string;
}

async function detectInput(text: string): Promise<Detection | null> {
  const plate = normalizePlate(text);
  if (isValidPlate(plate)) {
    return {
      state: 'detected_plate',
      data: { value: plate },
      keyboard: kbVehicleMode(),
      message: `Placa detectada: ${plate}. Consulte os dados completos sem máscara:`,
    };
  }
  const digits = onlyDigits(text);
  if (digits.length === 14 && isValidCnpj(digits)) {
    return { state: 'detected_cnpj', data: { value: digits }, message: 'CNPJ detectado. Executando consulta...' };
  }
  if (digits.length === 11 && isValidCpf(digits)) {
    return {
      state: 'detected_11_digits',
      data: { value: digits },
      keyboard: new InlineKeyboard()
        .text('Consultar como CPF', 'auto:cpf')
        .text('Consultar como Telefone', 'auto:phone'),
      message: 'Número de 11 dígitos detectado. Como deseja consultar?',
    };
  }
  return null;
}

function fieldLabel(key: string): string | null {
  const normalized = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/^_+/, '').toLowerCase();
  const labels: Record<string, string> = {
    cpf: 'CPF',
    cnpj: 'CNPJ',
    rg: 'RG',
    email: 'E-mail',
    emails: 'E-mails',
    telefone: 'Telefone',
    telefones: 'Telefones',
    situacao_cadastral: 'Situação cadastral',
    data_nascimento: 'Nascimento',
    nascimento: 'Nascimento',
    nome_mae: 'Mãe',
    razao_social: 'Razão social',
    nome_fantasia: 'Nome fantasia',
    endereco: 'Endereço',
    enderecos: 'Endereços',
    endereco_registro: 'Endereço de registro',
    participacao_em_empresas: 'Participação em empresas',
    nome: 'Nome',
    nome_social: 'Nome social',
    idade: 'Idade',
    obito: 'Óbito',
    empresa: 'Empresa',
    cargo: 'Cargo',
    data: 'Data',
    vinculo: 'Vínculo',
    detalhes: 'Detalhes',
    parentes: 'Parentes',
    pessoas_contato: 'Pessoas de contato',
    moradores_mesmo_domicilio: 'Moradores do mesmo domicílio',
    vinculos_trabalho: 'Vínculos de trabalho',
    alertas: 'Alertas',
    consta_ocorrencia: 'Consta ocorrência',
    consta_ocorrencia_ativa: 'Ocorrência ativa',
    municipio_emplacamento: 'Município de emplacamento',
    procedencia: 'Procedência',
    marca_modelo: 'Marca/modelo',
    ano_fabricacao: 'Ano de fabricação',
    ano_modelo: 'Ano/modelo',
    titular: 'Titular',
    documento: 'Documento',
    ddd: 'DDD',
    operadora: 'Operadora',
    portabilidade: 'Portabilidade',
    localizacao: 'Localização',
    proprietarios: 'Proprietários',
    proprietario: 'Proprietário',
    nome_proprietario: 'Nome do proprietário',
    veiculos: 'Veículos',
    placa: 'Placa',
    renavam: 'Renavam',
    chassi: 'Chassi',
    situacao: 'Situação',
    cor: 'Cor',
    quantidade_veiculos: 'Quantidade de veículos',
    quantidade_declarada: 'Quantidade declarada',
    lista_parcial: 'Lista parcial',
    historico: 'Histórico',
    entity: 'Entidade',
    provider: 'Provedor',
    consulta: 'Consulta',
    tipo: 'Tipo',
    valor: 'Valor',
    atributos: 'Outros atributos',
    socios: 'Sócios',
    tributacao: 'Tributação',
    atividades_secundarias: 'Atividades secundárias',
    inscricoes: 'Inscrições',
    pai: 'Pai',
    situacao_data: 'Data da situação',
    documentos: 'Documentos',
    roubo_furto: 'Roubo/furto',
    leilao: 'Leilão',
    comunicacao_venda: 'Comunicação de venda',
    fipe: 'Fipe',
    registro: 'Registro',
    indicadores: 'Indicadores',
    registration_status: 'Situação cadastral',
    registration_status_date: 'Data da situação',
    birth_date: 'Nascimento',
    mother_name: 'Mãe',
    father_name: 'Pai',
    legal_name: 'Razão social',
    trade_name: 'Nome fantasia',
    primary_activity: 'Atividade principal',
    secondary_activities: 'Atividades secundárias',
    simplified_tax: 'Tributação simplificada',
    state_registrations: 'Inscrições estaduais',
    partners: 'Sócios',
    name: 'Nome',
    status: 'Situação',
    theft: 'Roubo/furto',
    auction: 'Leilão',
    recall: 'Recall',
    value: 'Valor',
    country: 'País',
    city: 'Cidade',
    state: 'Estado',
    street: 'Rua',
    street_type: 'Tipo de logradouro',
    number: 'Número',
    complement: 'Complemento',
    district: 'Bairro',
    postal_code: 'CEP',
    plate: 'Placa',
    alternative_plate: 'Placa alternativa',
    chassis: 'Chassi',
    brand: 'Marca',
    model: 'Modelo',
    brand_model: 'Marca/modelo',
    submodel: 'Submodelo',
    version: 'Versão',
    manufacture_year: 'Ano de fabricação',
    model_year: 'Ano/modelo',
    color: 'Cor',
    owner: 'Proprietário',
    owner_name: 'Nome do proprietário',
    owner_document: 'Documento do proprietário',
    owner_document_type: 'Tipo de documento do proprietário',
    document_type: 'Tipo de documento',
    renainf: 'Multa Renainf',
    renajud: 'Renajud',
    issuance_pending: 'Emissão pendente',
    sale_communication: 'Comunicação de venda',
    alarm: 'Alarme',
    siniav: 'Siniav',
    fipe_candidates: 'Candidatos FIPE',
    fipe_code: 'Código FIPE',
    reference_month: 'Mês de referência',
    score: 'Pontuação',
    value_cents: 'Valor',
    average_price_cents: 'Preço médio',
    fuel: 'Combustível',
    engine_number: 'Número do motor',
    gearbox_number: 'Número do câmbio',
    body_type: 'Carroceria',
    kind: 'Espécie',
    type: 'Tipo',
    origin: 'Procedência',
    nationality: 'Nacionalidade',
    displacement_cc: 'Cilindrada',
    axle_count: 'Eixos',
    passenger_capacity: 'Capacidade de passageiros',
    total_gross_weight: 'Peso bruto total',
    max_traction_capacity: 'Capacidade máxima de tração',
    segment: 'Segmento',
    subsegment: 'Subsegmento',
    category: 'Categoria',
    power: 'Potência',
    exercise_year: 'Ano de exercício',
    crlv_issued_at: 'Emissão do CRLV',
    crv_issued_at: 'Emissão do CRV',
    chassis_remarked: 'Chassi remarcado',
    chassis_remark_description: 'Descrição de remarcação',
    invoiced: 'Faturado',
    importation: 'Importação',
    renavam_mascarado: 'Renavam mascarado',
    chassi_mascarado: 'Chassi mascarado',
    logradouro: 'Logradouro',
    bairro: 'Bairro',
    municipio: 'Município',
    uf: 'UF',
    cep: 'CEP',
    cidade: 'Cidade',
    estado: 'Estado',
    complemento: 'Complemento',
    numero: 'Número',
    area_code: 'DDD',
    e164: 'Telefone',
    sex: 'Sexo',
    genero: 'Gênero',
    orgao_emissor: 'Órgão emissor',
    data_emissao: 'Data de emissão',
    issuer: 'Órgão emissor',
    issue_date: 'Data de emissão',
    document_number: 'Número do documento',
    naturalidade: 'Naturalidade',
    estado_civil: 'Estado civil',
    profissao: 'Profissão',
    renda: 'Renda',
    titulo_eleitor: 'Título de eleitor',
    certificado_militar: 'Certificado militar',
    observacoes: 'Observações',
    data_abertura: 'Data de abertura',
    opening_date: 'Data de abertura',
    natureza_juridica: 'Natureza jurídica',
    legal_nature: 'Natureza jurídica',
    porte: 'Porte',
    company_size: 'Porte',
    capital_social: 'Capital social',
    share_capital: 'Capital social',
    motivo_situacao: 'Motivo da situação',
    status_reason: 'Motivo da situação',
    data_situacao: 'Data da situação',
    status_date: 'Data da situação',
    codigo: 'Código',
    code: 'Código',
    descricao: 'Descrição',
    description: 'Descrição',
    cnae: 'CNAE',
    inscricao: 'Inscrição',
    numero_inscricao: 'Número de inscrição',
    registration_number: 'Número de inscrição',
    participacao: 'Participação',
    participation_percent: 'Participação (%)',
    member_type: 'Tipo de participação',
    tax_option: 'Opção tributária',
    optante: 'Optante',
    simples: 'Simples',
    ano: 'Ano',
    periodo: 'Período',
    prestadora: 'Operadora',
    mensagem: 'Mensagem',
    id: 'Identificador',
    raw: 'Dados brutos',
  };
  return labels[normalized] ?? null;
}

function asRow(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : {};
}

function asList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function vehicleNumber(value: unknown, masked: unknown): string {
  if (value !== null && value !== undefined && value !== '') {
    return String(value);
  }
  return masked === true ? 'mascarado pela API (use Consulta Completa)' : '-';
}

function firstValue(...values: unknown[]): unknown {
  for (const value of values) {
    if (value !== null && value !== undefined && value !== '') {
      return value;
    }
  }
  return null;
}

function addressLine(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  const row = asRow(value);
  const city = asRow(firstValue(row.cidade, row.city, row.municipio));
  const state = asRow(firstValue(row.uf, row.state, row.estado));
  const street = firstValue(row.logradouro, row.street);
  const streetType = firstValue(row.street_type, row.tipo_logradouro);
  return [
    street ? [streetType, street].filter(Boolean).map(String).join(' ') : null,
    firstValue(row.numero, row.number),
    firstValue(row.complemento, row.complement),
    firstValue(row.bairro, row.district),
    firstValue(city.descricao, city.name, city.nome, row.cidade, row.city, row.municipio),
    firstValue(state.abbreviation, state.sigla, state.name, state.descricao, row.uf, row.state, row.estado),
    firstValue(row.cep, row.postal_code),
  ]
    .filter((part) => part !== null && part !== undefined && part !== '')
    .map(String)
    .join(', ');
}

function formatFields(value: unknown, keys: string[]): string {
  if (value === null || value === undefined || typeof value !== 'object') {
    return displayValue(value);
  }
  const row = asRow(value);
  return keys
    .filter((key) => row[key] !== null && row[key] !== undefined && row[key] !== '')
    .map((key) => {
      const label = fieldLabel(key);
      return label ? `${label}: ${displayValue(row[key])}` : null;
    })
    .filter((item): item is string => item !== null)
    .join(' | ');
}

function pushFields(lines: string[], title: string, value: unknown, keys: string[]): void {
  const source = Array.isArray(value) ? value : [value];
  const items = source
    .map((item) => formatFields(item, keys))
    .filter((item) => item !== '' && item !== '-');
  if (items.length === 0) {
    return;
  }
  lines.push('', `── ${title} ──`, ...items.map((item) => `• ${item}`));
}

function pushValues(lines: string[], title: string, value: unknown, formatter: (item: unknown) => string = displayValue): void {
  const items = asList(value)
    .map(formatter)
    .filter((item) => item !== '' && item !== '-');
  if (items.length === 0) {
    return;
  }
  lines.push('', `── ${title} ──`, ...items.map((item) => `• ${item}`));
}

function formatBool(value: unknown): string {
  const text = String(value ?? '').trim().toLowerCase();
  if (['true', 'sim', 's', '1', 'yes'].includes(text)) {
    return 'sim';
  }
  if (['false', 'nao', 'não', 'n', '0', 'no'].includes(text)) {
    return 'não';
  }
  return displayValue(value);
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === '') {
    return '-';
  }
  if (typeof value === 'boolean') {
    return value ? 'sim' : 'não';
  }
  if (typeof value === 'string' || typeof value === 'number') {
    return String(value);
  }
  if (Array.isArray(value)) {
    const items = value.map(displayValue).filter((item) => item !== '-');
    return items.length > 0 ? items.join(', ') : '-';
  }
  if (typeof value === 'object') {
    const items = Object.entries(value as Row)
      .filter(([, entryValue]) => entryValue !== null && entryValue !== undefined && entryValue !== '')
      .map(([key, entryValue]) => {
        const label = fieldLabel(key);
        return label ? `${label}: ${displayValue(entryValue)}` : null;
      })
      .filter((item): item is string => item !== null);
    return items.length > 0 ? items.join(' | ') : '-';
  }
  return String(value);
}

function pushSection(lines: string[], title: string, value: unknown, skip?: Set<string>): void {
  const source = Array.isArray(value) ? value : value && typeof value === 'object' ? [value] : [];
  const items = source
    .map((entry) => {
      if (!entry || typeof entry !== 'object') {
        return displayValue(entry);
      }
      const fields = Object.entries(entry as Row)
        .filter(([key, entryValue]) => !skip?.has(key) && entryValue !== null && entryValue !== undefined && entryValue !== '')
        .map(([key, entryValue]) => {
          const label = fieldLabel(key);
          return label ? `${label}: ${displayValue(entryValue)}` : null;
        })
        .filter((item): item is string => item !== null);
      if (fields.length === 1) {
        return fields[0].replace(/^[^:]*: /, '');
      }
      return fields.join(' | ');
    })
    .filter((item) => item !== '' && item !== '-');

  if (items.length === 0) {
    return;
  }
  lines.push('', `── ${title} ──`);
  for (const item of items) {
    lines.push(`• ${item}`);
  }
}

function formatPfDetails(row: Row): string {
  const lines = [
    'Dados da pessoa física',
    `Nome: ${displayValue(row.nome)}`,
    `CPF: ${displayValue(row.cpf)}`,
    `Situação cadastral: ${displayValue(row.situacao_cadastral)}`,
    `Nascimento: ${displayValue(row.nascimento)}`,
    `Mãe: ${displayValue(row.nome_mae)}`,
    `Sexo: ${displayValue(row.sexo)}`,
  ];
  pushValues(lines, 'Telefones', row.telefones);
  pushValues(lines, 'E-mails', row.emails);
  pushValues(lines, 'Endereços', row.enderecos, addressLine);
  pushFields(lines, 'Parentes', row.parentes, ['nome', 'vinculo', 'cpf', 'documento']);
  pushFields(lines, 'Pessoas de contato', row.pessoas_contato, ['nome', 'vinculo', 'telefone', 'documento']);
  pushFields(lines, 'Moradores do mesmo domicílio', row.moradores_mesmo_domicilio, ['nome', 'vinculo', 'documento']);
  pushFields(lines, 'Vínculos de trabalho', row.vinculos_trabalho, ['nome', 'vinculo', 'empresa', 'cargo', 'documento']);
  pushFields(lines, 'Participação em empresas', row.participacao_em_empresas, [
    'nome', 'razao_social', 'cnpj', 'participacao', 'participacao_percent', 'cargo', 'situacao',
  ]);
  const attributes = asRow(row.atributos);
  const federal = asRow(firstValue(attributes.dados_receita_federal, attributes.dadosReceitaFederal, attributes.conteudo));
  const documents = asRow(attributes.documentos);
  const details = formatFields(
    { ...attributes, ...federal, ...documents },
    [
      'pai', 'situacao_data', 'registration_status_date', 'rg', 'orgao_emissor', 'issuer',
      'data_emissao', 'issue_date', 'naturalidade', 'estado_civil', 'profissao', 'renda',
      'titulo_eleitor', 'certificado_militar', 'observacoes',
    ],
  );
  if (details !== '') {
    lines.push('', '── Detalhes cadastrais ──', `• ${details}`);
  }
  return lines.join('\n');
}

function formatCompanyDetails(row: Row): string {
  const lines = [
    'Dados da empresa',
    `Razão social: ${displayValue(row.razao_social)}`,
    `Nome fantasia: ${displayValue(row.nome_fantasia)}`,
    `CNPJ: ${displayValue(row.cnpj)}`,
    `Situação: ${displayValue(row.situacao_cadastral)}`,
    `CNAE: ${displayValue(row.cnae)}`,
    `Endereço: ${displayValue(row.endereco)}`,
  ];
  const attributes = asRow(row.atributos);
  pushFields(lines, 'Sócios', firstValue(attributes.socios, attributes.partners), [
    'nome', 'name', 'documento', 'document', 'cpf', 'cnpj', 'participacao', 'participation_percent', 'tipo', 'type',
  ]);
  pushFields(lines, 'Inscrições estaduais', firstValue(attributes.inscricoes, attributes.state_registrations), [
    'inscricao', 'numero_inscricao', 'registration_number', 'uf', 'state', 'status', 'situacao',
  ]);
  pushFields(lines, 'Atividades secundárias', firstValue(attributes.atividades_secundarias, attributes.secondary_activities), [
    'codigo', 'code', 'descricao', 'description', 'cnae',
  ]);
  pushFields(lines, 'Tributação', firstValue(attributes.tributacao, attributes.simplified_tax), [
    'optante', 'simples', 'tax_option', 'status', 'data', 'descricao',
  ]);
  const details = formatFields(
    { ...attributes, ...asRow(firstValue(attributes.documento, attributes.document)) },
    [
      'data_abertura', 'opening_date', 'natureza_juridica', 'legal_nature', 'porte', 'company_size',
      'capital_social', 'share_capital', 'motivo_situacao', 'status_reason', 'data_situacao', 'status_date',
    ],
  );
  if (details !== '') {
    lines.push('', '── Detalhes cadastrais ──', `• ${details}`);
  }
  return lines.join('\n');
}

function formatPhoneDetails(row: Row): string {
  const lines = [
    'Dados do telefone',
    `Número: ${displayValue(row.telefone)}`,
    `Titular: ${displayValue(row.titular)}`,
    `Documento: ${displayValue(row.documento)}`,
    `DDD: ${displayValue(row.ddd)}`,
    `Operadora: ${displayValue(row.operadora)}`,
    `Portabilidade: ${displayValue(row.portabilidade)}`,
    `Localização: ${displayValue(row.localizacao)}`,
  ];
  const owners = asList(row.proprietarios);
  pushFields(lines, 'Proprietários', owners, ['nome', 'documento', 'cpf', 'ddd', 'telefone', 'localizacao']);
  const addresses = owners.flatMap((owner) => asList(asRow(owner).enderecos));
  pushValues(lines, 'Endereços dos proprietários', addresses, addressLine);
  const attributes = asRow(row.atributos);
  pushFields(lines, 'Histórico da operadora', firstValue(attributes.historico, attributes.historico_operadora), [
    'prestadora', 'operadora', 'data', 'periodo', 'mensagem',
  ]);
  return lines.join('\n');
}

function formatVehicleDetails(row: Row): string {
  const owner = asRow(row.proprietario);
  const alertas = asRow(row.alertas);
  const lines = [
    'Dados do veículo',
    `Placa: ${displayValue(row.placa)}`,
    `Renavam: ${vehicleNumber(row.renavam, row.renavam_mascarado)}`,
    `Chassi: ${vehicleNumber(row.chassi, row.chassi_mascarado)}`,
    `Marca/modelo: ${displayValue(row.marca_modelo)}`,
    `Ano de fabricação: ${displayValue(row.ano_fabricacao)}`,
    `Ano/modelo: ${displayValue(row.ano_modelo)}`,
    `Cor: ${displayValue(row.cor)}`,
    `Situação: ${displayValue(row.situacao)}`,
    `Proprietário: ${displayValue(owner.nome ?? row.nome_proprietario)}`,
    `Documento do proprietário: ${displayValue(owner.documento)}`,
    `Endereço de registro: ${displayValue(row.endereco_registro)}`,
  ];
  const alertLines = Object.entries(alertas)
    .filter(([key, value]) => key !== 'historico' && value !== null && value !== undefined && value !== '')
    .map(([key, value]) => {
      const label = fieldLabel(key);
      return label ? `• ${label}: ${displayValue(value)}` : null;
    })
    .filter((item): item is string => item !== null);
  if (alertLines.length > 0) {
    lines.push('', '── Alertas ──', ...alertLines);
  }
  const history = asList(alertas.historico);
  if (history.length > 0) {
    const historyLines = history.slice(0, 10).map((item) => {
      const entry = asRow(item);
      return Object.entries(entry)
        .filter(([key, value]) => key !== 'chassi' && value !== null && value !== undefined && value !== '')
        .map(([key, value]) => {
          const label = fieldLabel(key);
          return label ? `${label}: ${displayValue(value)}` : null;
        })
        .filter((item): item is string => item !== null)
        .join(' | ');
    }).filter((item) => item !== '');
    if (historyLines.length > 0) {
      lines.push('', '── Histórico de alertas ──', ...historyLines.map((item) => `• ${item}`));
    }
    if (history.length > 10) {
      lines.push(`• ... e ${history.length - 10} ocorrência(s) não exibida(s)`);
    }
  }
  const missing: string[] = [];
  if (!row.renavam) {
    missing.push('Renavam');
  }
  if (!row.chassi) {
    missing.push('Chassi');
  }
  if (!owner.nome && !row.nome_proprietario) {
    missing.push('nome do proprietário');
  }
  if (!row.endereco_registro) {
    missing.push('cidade/UF de registro');
  }
  if (missing.length > 0) {
    lines.push('', `Não informado pela API nesta consulta: ${missing.join(', ')}. Use Consulta Completa para buscar esses dados.`);
  }
  return lines.join('\n');
}

function formatFleetDetails(row: Row): string {
  const lines = [
    'Dados da frota',
    `CPF: ${displayValue(row.cpf)}`,
    `Nome do proprietário: ${displayValue(row.nome_proprietario)}`,
    `Quantidade de veículos: ${displayValue(row.quantidade_veiculos)}`,
    `Quantidade declarada: ${displayValue(row.quantidade_declarada)}`,
    `Lista parcial: ${formatBool(row.lista_parcial)}`,
  ];
  pushFields(lines, 'Veículos', row.veiculos, [
    'placa', 'renavam', 'chassi', 'marca_modelo', 'marca', 'modelo', 'ano', 'ano_fabricacao', 'ano_modelo', 'cor', 'situacao',
  ]);
  return lines.join('\n');
}

function formatGenericDetails(row: Row): string {
  const lines = ['Dados da consulta'];
  const hidden = new Set(['entity', 'provider', 'atributos', 'consulta', 'raw', 'response', 'data', 'request_id', 'billing', 'id']);
  const skip = new Set(['detalhes', 'atributos', 'raw', 'response', 'data', 'metadata']);
  for (const [key, value] of Object.entries(row)) {
    const label = fieldLabel(key);
    if (!label || hidden.has(key) || value === null || value === undefined || value === '') {
      continue;
    }
    if (Array.isArray(value) || typeof value === 'object') {
      pushSection(lines, label, value, skip);
      continue;
    }
    lines.push(`${label}: ${displayValue(value)}`);
  }
  return lines.join('\n');
}

function formatDetails(payload: unknown): string {
  const row = asRow(payload);
  switch (row.entity) {
    case 'PF':
      return formatPfDetails(row);
    case 'EMPRESA':
      return formatCompanyDetails(row);
    case 'TELEFONE':
      return formatPhoneDetails(row);
    case 'VEICULO':
      return formatVehicleDetails(row);
    case 'VEICULO_FROTA':
      return formatFleetDetails(row);
    default:
      return formatGenericDetails(row);
  }
}

function paginateText(text: string, pageSize = 3200): string[] {
  const safe = text.trim() || 'Sem dados para exibir.';
  const chunks: string[] = [];
  for (let index = 0; index < safe.length; index += pageSize) {
    chunks.push(safe.slice(index, index + pageSize));
  }
  return chunks.length > 0 ? chunks : ['Sem dados para exibir.'];
}

async function canAccessQuery(tgUserId: number, query: Row): Promise<boolean> {
  const user = await findWalletUserByTelegram(store, tgUserId);
  return Boolean(user && (String(query.user_id) === String(user.id) || user.role === 'admin'));
}

type ReplyContext = Context;

async function replyInsufficient(
  ctx: ReplyContext,
  user: Row,
  input: { entity: string; keyType: string; keyValue: string; mode?: 'basic' | 'full'; moduleKey?: string },
): Promise<void> {
  try {
    const price = await resolvePrice(store, input.entity, input.keyType, input.mode ?? 'basic', input.moduleKey);
    const balance = await getWalletBalance(store, String(user.id));
    const missing = Math.max(0, price.priceCents - balance);
    await ctx.reply(
      `Saldo insuficiente. Faltam ${formatMoney(missing)} para esta consulta. Escolha um pacote para adicionar créditos:`,
      { reply_markup: await kbPackages() },
    );
  } catch {
    await ctx.reply('Saldo insuficiente. Use Adicionar PIX para recarregar.', { reply_markup: await kbMain() });
  }
}

async function runAndReply(
  ctx: ReplyContext,
  input: { entity: string; keyType: string; keyValue: string; mode?: 'basic' | 'full'; moduleKey?: string; renavamFilter?: string },
): Promise<void> {
  const tgUser = ctx.from!;
  const user = await findWalletUserByTelegram(store, tgUser.id);
  if (!user) {
    await ctx.reply('Usuário não encontrado. Use /start.');
    return;
  }
  let query: Row;
  try {
    query = await runQuery(store, {
      userId: String(user.id),
      entity: input.entity,
      keyType: input.keyType,
      keyValue: input.keyValue,
      mode: input.mode ?? 'basic',
      moduleKey: input.moduleKey,
    });
  } catch (error) {
    if (error instanceof InsufficientBalanceError) {
      await replyInsufficient(ctx, user, input);
      return;
    }
    await ctx.reply(error instanceof PermissionError || error instanceof Error ? error.message : 'Erro interno ao processar a consulta.');
    return;
  }
  await logAction(store, {
    actorUserId: user.id,
    action: 'query.executed',
    targetType: 'query',
    targetId: query.id,
    metadata: {
      entity: input.entity,
      key_type: input.keyType,
      mode: input.mode ?? 'basic',
      status: query.status,
      provider: query.provider,
      charged_cents: query.charged_cents ?? 0,
    },
  });
  if (query.status !== 'completed') {
    await ctx.reply(`Consulta falhou: ${query.error || 'erro desconhecido'}. O valor reservado foi estornado.`, { reply_markup: await kbMain() });
    return;
  }
  const result = await store.selectById('query_results', query.id, 'query_id');
  let normalized: Row = (result?.normalized_json as Row) ?? {};
  if (input.renavamFilter) {
    const vehicles = Array.isArray(normalized.veiculos) ? normalized.veiculos : [];
    const match = vehicles.find((vehicle) => vehicleRenavam(vehicle) === input.renavamFilter);
    if (!match) {
      await ctx.reply('Renavam não encontrado na frota do CPF informado.', { reply_markup: await kbMain() });
      return;
    }
    normalized = normalizeFleetVehicle(
      String(normalized.provider ?? query.provider ?? 'apibrasil'),
      match as Row,
      normalized,
      input.renavamFilter,
    );
  }
  const balance = await getWalletBalance(store, String(user.id));
  const pages = paginateText(
    `${formatDetails(normalized)}\n\nCobrança: ${formatMoney(Number(query.charged_cents ?? 0))}\nSaldo: ${formatMoney(balance)}.`,
  );
  for (let index = 0; index < pages.length; index += 1) {
    const header = pages.length > 1 ? `Resposta ${index + 1}/${pages.length}\n\n` : '';
    await ctx.reply(`${header}${pages[index]}`, {
      reply_markup: index === pages.length - 1 ? kbQuery(query.id) : undefined,
    });
  }
}

bot.command('start', async (ctx) => {
  const key = sessionKey(ctx.chat!.id, ctx.from!.id);
  await clearState(key);
  const user = await getOrCreateUser(ctx.from!);
  if (await hasConsent(store, user)) {
    const balance = await getWalletBalance(store, String(user.id));
    await ctx.reply(homeText(balance), { reply_markup: await kbMain() });
    await ctx.reply('Use o menu inferior para saldo, PIX, tabela e histórico.', { reply_markup: kbHomeReply() });
    return;
  }
  await ctx.reply(
    'Para usar o bot é necessário consentir com o tratamento de dados para execução das consultas e cobrança. ' +
      'Você pode solicitar exportação com /meusdados e exclusão com /excluirmeusdados.',
    { reply_markup: kbConsent() },
  );
});

bot.command('meusdados', async (ctx) => {
  const user = await findWalletUserByTelegram(store, ctx.from!.id);
  if (!user) {
    await ctx.reply('Usuário não encontrado. Use /start.');
    return;
  }
  const data = await exportUserData(store, String(user.id));
  const content = JSON.stringify(data, null, 2);
  await ctx.replyWithDocument(new InputFile(content, 'meus_dados.json'));
});

bot.command('excluirmeusdados', async (ctx) => {
  const user = await findWalletUserByTelegram(store, ctx.from!.id);
  if (!user) {
    await ctx.reply('Usuário não encontrado. Use /start.');
    return;
  }
  await requestDeletion(store, String(user.id));
  await ctx.reply('Solicitação de exclusão registrada. Ela será revisada pelo administrador.');
});

bot.on('callback_query:data', async (ctx) => {
  const data = ctx.callbackQuery.data;
  const key = sessionKey(ctx.chat?.id ?? ctx.from!.id, ctx.from!.id);
  const tgUser = ctx.from!;
  try {
    if (data === 'consent:accept') {
      const user = await getOrCreateUser(tgUser);
      await acceptConsent(store, String(user.id));
      const balance = (await grantWelcomeBonus(store, String(user.id), WELCOME_BONUS_CENTS))
        ?? (await getWalletBalance(store, String(user.id)));
      await ctx.reply(`Termos aceitos. Você recebeu ${formatMoney(WELCOME_BONUS_CENTS)} de bônus.`, { reply_markup: kbHomeReply() });
      await ctx.reply(homeText(balance), { reply_markup: await kbMain() });
      return;
    }
    if (data === 'home') {
      await clearState(key);
      const user = await findWalletUserByTelegram(store, tgUser.id);
      const balance = user ? await getWalletBalance(store, String(user.id)) : 0;
      await ctx.reply(homeText(balance), { reply_markup: await kbMain() });
      return;
    }
    if (data === 'account') {
      const user = await findWalletUserByTelegram(store, tgUser.id);
      if (!user) {
        await ctx.reply('Usuário não encontrado.');
        return;
      }
      const links = await store.select('user_telegram_accounts', { eq: { user_id: String(user.id) } });
      await ctx.reply(
        `Conta: ${user.name || user.username}\nStatus: ${user.status}\n` +
          `Consentimento: ${(await hasConsent(store, user)) ? 'sim' : 'não'}\n` +
          `Saldo: ${formatMoney(await getWalletBalance(store, String(user.id)))}\n` +
          `Telegrams vinculados: ${links.length}`,
        { reply_markup: kbHomeReply() },
      );
      return;
    }
    if (data === 'wallet:balance') {
      const user = await findWalletUserByTelegram(store, tgUser.id);
      if (!user) {
        await ctx.reply('Use /start para criar sua conta.');
        return;
      }
      await ctx.reply(`Seu saldo: ${formatMoney(await getWalletBalance(store, String(user.id)))}`, { reply_markup: kbHomeReply() });
      return;
    }
    if (data === 'wallet:history') {
      const user = await findWalletUserByTelegram(store, tgUser.id);
      if (!user) {
        await ctx.reply('Use /start para criar sua conta.');
        return;
      }
      const movements = await walletHistory(store, String(user.id));
      const lines = movements.length === 0
        ? ['Nenhuma movimentação ainda.']
        : movements.map((item) => `${new Date(String(item.created_at)).toLocaleString('pt-BR')} — ${item.description || item.kind}: ${signedCents(Number(item.amount_cents ?? 0))}`);
      await ctx.reply(`Histórico da carteira:\n${lines.join('\n')}`, { reply_markup: kbHomeReply() });
      return;
    }
    if (data === 'wallet:prices') {
      await ctx.reply(await priceTable(store), { reply_markup: kbHomeReply() });
      return;
    }
    if (data === 'wallet:add' || data === 'billing:checkout') {
      const user = await findWalletUserByTelegram(store, tgUser.id);
      if (!user || !(await hasConsent(store, user))) {
        await ctx.reply('Aceite os termos com /start antes de adicionar créditos.');
        return;
      }
      await ctx.reply('Escolha um pacote de créditos:', { reply_markup: await kbPackages() });
      return;
    }
    if (data.startsWith('package:')) {
      const user = await findWalletUserByTelegram(store, tgUser.id);
      if (!user || !(await hasConsent(store, user))) {
        await ctx.reply('Aceite os termos com /start antes de adicionar créditos.');
        return;
      }
      try {
        const pix = await createPixTopup(store, {
          userId: String(user.id),
          planId: data.slice('package:'.length),
          chatId: tgUser.id,
          email: user.email ?? null,
        });
        const caption = [
          `PIX de ${formatMoney(Number(pix.amount_cents))} gerado.`,
          `${formatMoney(Number(pix.credit_cents))} serão creditados após confirmação.`,
          'Código copia e cola:',
          String(pix.qr_code || pix.checkout_url || 'Será enviado pelo Mercado Pago.'),
          'Válido por 30 minutos.',
        ].join('\n');
        if (pix.qr_code_base64) {
          const bytes = Uint8Array.from(atob(String(pix.qr_code_base64)), (char) => char.charCodeAt(0));
          await ctx.replyWithPhoto(new InputFile(bytes, 'pix.png'), { caption, reply_markup: kbHomeReply() });
        } else {
          await ctx.reply(caption, { reply_markup: kbHomeReply() });
        }
      } catch (error) {
        await ctx.reply(`Não foi possível gerar o PIX: ${error instanceof Error ? error.message : String(error)}`);
      }
      return;
    }
    if (data.startsWith('auto:')) {
      const state = await readState(key);
      const value = String(state.data.value ?? '');
      await clearState(key);
      if (data === 'auto:cpf') {
        await runAndReply(ctx, { entity: 'PF', keyType: 'cpf', keyValue: value });
      } else {
        await runAndReply(ctx, { entity: 'TELEFONE', keyType: 'telefone', keyValue: normalizePhone(value) });
      }
      return;
    }
    if (data.startsWith('vehmode:')) {
      const state = await readState(key);
      const value = String(state.data.value ?? '');
      await clearState(key);
      await runAndReply(ctx, {
        entity: 'VEICULO',
        keyType: 'placa',
        keyValue: value,
        mode: 'full',
      });
      return;
    }
    if (['pf:cpf', 'phone:start', 'company:cnpj'].includes(data)) {
      const access = await ensureAccess(tgUser);
      if (!access.ok) {
        await ctx.reply(access.message);
        return;
      }
      const mapping: Record<string, { state: string; message: string }> = {
        'pf:cpf': { state: 'pf_cpf', message: 'Informe o CPF (somente números ou formatado):' },
        'phone:start': { state: 'phone', message: 'Informe o telefone com DDD:' },
        'company:cnpj': { state: 'company_cnpj', message: 'Informe o CNPJ (somente números ou formatado):' },
      };
      const selected = mapping[data]!;
      await writeState(key, tgUser.id, selected.state, {});
      await ctx.reply(selected.message);
      return;
    }
    if (data.startsWith('module:')) {
      const access = await ensureAccess(tgUser);
      if (!access.ok) {
        await ctx.reply(access.message);
        return;
      }
      const moduleKey = data.slice('module:'.length);
      const module = (await activeModules(store)).find((item) => item.moduleKey === moduleKey);
      if (!module) {
        await ctx.reply('Módulo não encontrado ou inativo.');
        return;
      }
      await writeState(key, tgUser.id, 'module_input', { module_key: moduleKey });
      await ctx.reply(modulePrompt(module));
      return;
    }
    if (data.startsWith('veh:')) {
      const access = await ensureAccess(tgUser);
      if (!access.ok) {
        await ctx.reply(access.message);
        return;
      }
      const keyType = data.split(':', 2)[1] ?? 'placa';
      const labels: Record<string, string> = {
        placa: 'a placa',
        renavam: 'o Renavam',
        cpf: 'o CPF atrelado ao veículo',
      };
      await writeState(key, tgUser.id, 'vehicle_key', { vehicle_key_type: keyType });
      await ctx.reply(`Informe ${labels[keyType] ?? keyType}:`);
      return;
    }
    if (data.startsWith('detail:')) {
      const [, queryId, pageRaw] = data.split(':');
      const query = await store.selectById('queries', queryId ?? '');
      if (!query || !(await canAccessQuery(tgUser.id, query))) {
        await ctx.reply('Consulta não encontrada.');
        return;
      }
      const result = await store.selectById('query_results', queryId ?? '', 'query_id');
      if (!result) {
        await ctx.reply('Consulta não encontrada.');
        return;
      }
      const chunks = paginateText(formatDetails(result.normalized_json));
      const page = Math.max(0, Math.min(Number.parseInt(pageRaw ?? '0', 10) || 0, chunks.length - 1));
      const keyboard = new InlineKeyboard();
      if (page > 0) {
        keyboard.text('Voltar', `detail:${queryId}:${page - 1}`);
      }
      if (page < chunks.length - 1) {
        keyboard.text('Avançar', `detail:${queryId}:${page + 1}`);
      }
      await ctx.reply(`Detalhes ${page + 1}/${chunks.length}\n\n${chunks[page]}`, {
        reply_markup: keyboard,
      });
      return;
    }
  } finally {
    await ctx.answerCallbackQuery();
  }
});

bot.on('message:text', async (ctx) => {
  const key = sessionKey(ctx.chat!.id, ctx.from!.id);
  const { state, data } = await readState(key);
  const text = ctx.message.text;
  const tgUser = ctx.from!;
  if (!state) {
    const user = await findWalletUserByTelegram(store, tgUser.id);
    if (!user) {
      await ctx.reply('Use /start para criar sua conta.', { reply_markup: kbHomeReply() });
      return;
    }
    if (!(await hasConsent(store, user))) {
      await ctx.reply('Aceite os termos com /start antes de consultar.', { reply_markup: kbConsent() });
      return;
    }
    const menu = text.trim();
    if (menu === 'Meu Saldo') {
      await ctx.reply(`Seu saldo: ${formatMoney(await getWalletBalance(store, String(user.id)))}`, { reply_markup: kbHomeReply() });
      return;
    }
    if (menu === 'Adicionar PIX') {
      await ctx.reply('Escolha um pacote de créditos:', { reply_markup: await kbPackages() });
      return;
    }
    if (menu === 'Tabela de Preços') {
      await ctx.reply(await priceTable(store), { reply_markup: kbHomeReply() });
      return;
    }
    if (menu === 'Histórico') {
      const movements = await walletHistory(store, String(user.id));
      const lines = movements.length === 0
        ? ['Nenhuma movimentação ainda.']
        : movements.map((item) => `${new Date(String(item.created_at)).toLocaleString('pt-BR')} — ${item.description || item.kind}: ${signedCents(Number(item.amount_cents ?? 0))}`);
      await ctx.reply(`Histórico da carteira:\n${lines.join('\n')}`, { reply_markup: kbHomeReply() });
      return;
    }
    if (menu === 'Nova consulta') {
      await ctx.reply(homeText(await getWalletBalance(store, String(user.id))), { reply_markup: await kbMain() });
      return;
    }
    const detected = await detectInput(text);
    if (!detected) {
      await ctx.reply(homeText(await getWalletBalance(store, String(user.id))), { reply_markup: await kbMain() });
      return;
    }
    if (detected.state === 'detected_cnpj') {
      await clearState(key);
      await runAndReply(ctx, { entity: 'EMPRESA', keyType: 'cnpj', keyValue: detected.data.value });
      return;
    }
    await writeState(key, tgUser.id, detected.state, detected.data);
    await ctx.reply(detected.message, detected.keyboard ? { reply_markup: detected.keyboard } : undefined);
    return;
  }

  if (state === 'module_input') {
    await clearState(key);
    const moduleKey = String(data.module_key ?? '');
    const module = (await activeModules(store)).find((item) => item.moduleKey === moduleKey);
    if (!module) {
      await ctx.reply('Módulo não encontrado ou inativo.');
      return;
    }
    const access = await ensureAccess(tgUser);
    if (!access.ok) {
      await ctx.reply(access.message);
      return;
    }
    const parts = text.trim().split(/\s+/).filter(Boolean);
    if (module.entity === 'PF') {
      const cpf = onlyDigits(text);
      if (!isValidCpf(cpf)) {
        await ctx.reply('CPF inválido. Tente novamente.');
        return;
      }
      await runAndReply(ctx, { entity: 'PF', keyType: 'cpf', keyValue: cpf, mode: module.mode, moduleKey });
      return;
    }
    if (module.entity === 'EMPRESA') {
      const cnpj = onlyDigits(text);
      if (!isValidCnpj(cnpj)) {
        await ctx.reply('CNPJ inválido. Tente novamente.');
        return;
      }
      await runAndReply(ctx, { entity: 'EMPRESA', keyType: 'cnpj', keyValue: cnpj, mode: module.mode, moduleKey });
      return;
    }
    if (module.entity === 'TELEFONE') {
      const phone = normalizePhone(text);
      if (!isValidPhone(phone)) {
        await ctx.reply('Telefone inválido. Informe DDD + número.');
        return;
      }
      await runAndReply(ctx, { entity: 'TELEFONE', keyType: 'telefone', keyValue: phone, mode: module.mode, moduleKey });
      return;
    }
    if (module.keyType === 'renavam') {
      const renavam = onlyDigits(parts[0] ?? '');
      const cpf = onlyDigits(parts[1] ?? '');
      if (!isValidRenavam(renavam) || !isValidCpf(cpf)) {
        await ctx.reply('Renavam ou CPF inválido. Informe os dois valores no formato solicitado.');
        return;
      }
      await runAndReply(ctx, {
        entity: 'VEICULO',
        keyType: 'cpf',
        keyValue: cpf,
        mode: module.mode,
        moduleKey,
        renavamFilter: renavam,
      });
      return;
    }
    if (module.keyType === 'placa') {
      const plate = normalizePlate(parts[0] ?? '');
      if (!isValidPlate(plate)) {
        await ctx.reply('Placa inválida. Use formato ABC1234 ou ABC1D23.');
        return;
      }
      await runAndReply(ctx, { entity: 'VEICULO', keyType: 'placa', keyValue: plate, mode: module.mode, moduleKey });
      return;
    }
    const cpf = onlyDigits(parts[0] ?? '');
    if (!isValidCpf(cpf)) {
      await ctx.reply('CPF inválido. Tente novamente.');
      return;
    }
    await runAndReply(ctx, {
      entity: module.entity === 'VEICULO_FROTA' ? 'VEICULO_FROTA' : 'VEICULO',
      keyType: 'cpf',
      keyValue: cpf,
      mode: module.mode,
      moduleKey,
    });
    return;
  }

  if (state === 'pf_cpf') {
    await clearState(key);
    const access = await ensureAccess(tgUser);
    if (!access.ok) {
      await ctx.reply(access.message);
      return;
    }
    const cpf = onlyDigits(text);
    if (!isValidCpf(cpf)) {
      await ctx.reply('CPF inválido. Tente novamente.');
      return;
    }
    await runAndReply(ctx, { entity: 'PF', keyType: 'cpf', keyValue: cpf });
    return;
  }

  if (state === 'phone') {
    await clearState(key);
    const access = await ensureAccess(tgUser);
    if (!access.ok) {
      await ctx.reply(access.message);
      return;
    }
    const phone = normalizePhone(text);
    if (!isValidPhone(phone)) {
      await ctx.reply('Telefone inválido. Informe DDD + número.');
      return;
    }
    await runAndReply(ctx, { entity: 'TELEFONE', keyType: 'telefone', keyValue: phone });
    return;
  }

  if (state === 'company_cnpj') {
    await clearState(key);
    const access = await ensureAccess(tgUser);
    if (!access.ok) {
      await ctx.reply(access.message);
      return;
    }
    const cnpj = onlyDigits(text);
    if (!isValidCnpj(cnpj)) {
      await ctx.reply('CNPJ inválido. Tente novamente.');
      return;
    }
    await runAndReply(ctx, { entity: 'EMPRESA', keyType: 'cnpj', keyValue: cnpj });
    return;
  }

  if (state === 'vehicle_key') {
    const keyType = String(data.vehicle_key_type ?? 'placa');
    let value = text.trim();
    if (keyType === 'renavam') {
      const renavam = onlyDigits(value);
      if (!isValidRenavam(renavam)) {
        await ctx.reply('Renavam inválido.');
        return;
      }
      await writeState(key, tgUser.id, 'vehicle_renavam_cpf', { ...data, renavam_value: renavam });
      await ctx.reply('Renavam recebido. Informe o CPF do proprietário para localizar o veículo na frota:');
      return;
    }
    await clearState(key);
    const access = await ensureAccess(tgUser);
    if (!access.ok) {
      await ctx.reply(access.message);
      return;
    }
    if (keyType === 'placa') {
      value = normalizePlate(value);
      if (!isValidPlate(value)) {
        await ctx.reply('Placa inválida. Use formato ABC1234 ou ABC1D23.');
        return;
      }
      await writeState(key, tgUser.id, 'detected_plate', { value });
      await ctx.reply(`Placa detectada: ${value}. Escolha o tipo de consulta:`, { reply_markup: kbVehicleMode() });
      return;
    }
    if (keyType === 'cpf') {
      value = onlyDigits(value);
      if (!isValidCpf(value)) {
        await ctx.reply('CPF inválido.');
        return;
      }
    }
    await runAndReply(ctx, { entity: 'VEICULO', keyType, keyValue: value, mode: 'full' });
    return;
  }

  if (state === 'vehicle_renavam_cpf') {
    await clearState(key);
    const access = await ensureAccess(tgUser);
    if (!access.ok) {
      await ctx.reply(access.message);
      return;
    }
    const cpf = onlyDigits(text);
    if (!isValidCpf(cpf)) {
      await ctx.reply('CPF inválido. Tente novamente.');
      return;
    }
    await runAndReply(ctx, {
      entity: 'VEICULO',
      keyType: 'cpf',
      keyValue: cpf,
      mode: 'full',
      renavamFilter: String(data.renavam_value ?? ''),
    });
  }
});

const handleUpdate = webhookCallback(bot, 'std/http');

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') {
    return Response.json({ ok: false, error: 'method not allowed' }, { status: 405 });
  }
  const secret = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
  if (!secret || secret !== config.telegram.webhookSecret) {
    return Response.json({ ok: false, error: 'invalid secret' }, { status: 401 });
  }
  try {
    await bootstrap(store);
    return await handleUpdate(request);
  } catch (error) {
    return Response.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, { status: 503 });
  }
});
