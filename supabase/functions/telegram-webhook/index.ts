import { Bot, InlineKeyboard, InputFile, Keyboard, webhookCallback } from 'npm:grammy@^1.38.0';
import type { Context } from 'npm:grammy@^1.38.0';
import { logAction } from '../_shared/audit.ts';
import { createPixTopup } from '../_shared/billing.ts';
import { decryptText, encryptText } from '../_shared/crypto.ts';
import { config, validateRuntime } from '../_shared/env.ts';
import { acceptConsent, exportUserData, hasConsent, requestDeletion } from '../_shared/dsr.ts';
import { activeModules, isAsyncQuery, publicQueryFor, type ActiveModule } from '../_shared/modules.ts';
import { formatMoney, packagePaymentSummary, priceTable, resolvePrice, WELCOME_BONUS_CENTS } from '../_shared/pricing.ts';
import { PermissionError, QueryPriceChangedError, runQuery, validateQueryInputField } from '../_shared/queries.ts';
import { createStore } from '../_shared/store.ts';
import { getApiBrasilPdfUrl, omitPdfLinks } from '../_shared/telegram-documents.ts';
import { findWalletUserByTelegram, resolveOrCreateWalletUser } from '../_shared/telegram-users.ts';
import type { Row } from '../_shared/types.ts';
import { getWalletBalance, grantWelcomeBonus, InsufficientBalanceError, walletHistory } from '../_shared/wallet.ts';
import { isValidCnpj, isValidCpf, isValidPlate, normalizePlate, onlyDigits } from '../_shared/validators.ts';

const store = createStore();
const bot = new Bot(config.telegram.token || 'invalid-token');

bot.use(async (ctx, next) => {
  if (ctx.chat?.type === 'private') {
    await next();
    return;
  }
  if (ctx.message) {
    await ctx.reply('Para proteger seus dados, use o bot em uma conversa privada.');
    return;
  }
  if (ctx.callbackQuery) {
    await ctx.answerCallbackQuery({ text: 'Abra uma conversa privada com o bot.' });
    return;
  }
  await next();
});

function kbHomeReply(): Keyboard {
  return new Keyboard()
    .text('Meu Saldo')
    .text('Adicionar PIX')
    .row()
    .text('Tabela de Preços')
    .text('Histórico')
    .row()
    .text('Nova consulta')
    .resized(true)
    .oneTime(true);
}

async function kbMain(): Promise<InlineKeyboard> {
  const modules = await activeModules(store);
  const keyboard = new InlineKeyboard();
  const groups = new Map<number, string>();
  for (const option of modules) {
    groups.set(option.groupOrder, option.group);
  }
  for (const [groupOrder, label] of groups) {
    keyboard.text(label.slice(0, 55), `group:${groupOrder}`).row();
  }
  return keyboard
    .text('Adicionar PIX', 'wallet:add')
    .row()
    .text('Minha conta', 'account');
}

async function kbGroup(groupOrder: number): Promise<InlineKeyboard> {
  const modules = (await activeModules(store)).filter((module) => module.groupOrder === groupOrder);
  const keyboard = new InlineKeyboard();
  for (const module of modules) {
    keyboard.text(module.label.slice(0, 55), `module:${module.moduleKey}`).row();
  }
  return keyboard.text('Voltar às categorias', 'home');
}

async function kbPackages(): Promise<InlineKeyboard> {
  const plans = await store.select('plans', { eq: { active: true }, order: { column: 'price_cents', ascending: true }, limit: 10 });
  const keyboard = new InlineKeyboard();
  for (const plan of plans.filter((item) => String(item.kind ?? 'package') !== 'legacy')) {
    keyboard.text(
      `${plan.name ?? 'Pacote'} — ${packagePaymentSummary(
        Number(plan.price_cents ?? 0),
        Number(plan.credit_cents ?? plan.price_cents ?? 0),
      )}`,
      `package:${plan.id}`,
    ).row();
  }
  return keyboard.text('Voltar', 'home');
}

function modulePrompt(module: ActiveModule, fieldIndex = 0): string {
  const field = module.inputFields[fieldIndex];
  if (!field) {
    return `Não há campos de entrada configurados para ${module.label}.`;
  }
  const optional = field.optional ? ' (opcional; envie - para pular)' : '';
  const dateHint = field.type === 'date' ? '\nUse o formato DD/MM/AAAA.' : '';
  const choiceHint = field.type === 'choice'
    ? `\nOpções: ${field.options?.map((option) => option.label).join(', ')}.`
    : '';
  const municipalityHint = field.type === 'municipality'
    ? '\nFormato: Cidade-UF (ex.: Sao Paulo-SP). A consulta depende da cobertura do município pela APIBrasil.'
    : '';
  const step = module.inputFields.length > 1 ? ` (${fieldIndex + 1}/${module.inputFields.length})` : '';
  return `${module.label}\nInforme ${field.label}${step}${optional}.${dateHint}${choiceHint}${municipalityHint}`;
}

function kbCancelModule(): InlineKeyboard {
  return new InlineKeyboard().text('Cancelar consulta', 'module:cancel');
}

function kbQueryConfirmation(): InlineKeyboard {
  return new InlineKeyboard()
    .text('Confirmar consulta', 'query:confirm')
    .text('Cancelar', 'query:cancel');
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

function publicModuleKey(entity: string, keyType: string): string {
  return publicQueryFor(entity, keyType, 'full')?.moduleKey ?? '';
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
      message: `Placa detectada: ${plate}. Consultando os dados completos...`,
    };
  }
  const digits = onlyDigits(text);
  const cnpj = text.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cnpj.length === 14 && isValidCnpj(cnpj)) {
    return { state: 'detected_cnpj', data: { value: cnpj }, message: 'CNPJ detectado. Executando consulta...' };
  }
  if (digits.length === 11 && isValidCpf(digits)) {
    return {
      state: 'detected_cpf',
      data: { value: digits },
      message: 'CPF detectado. Iniciando consulta básica...',
    };
  }
  return null;
}

const VALUE_TRANSLATIONS: Record<string, string> = {
  true: 'sim',
  false: 'não',
  yes: 'sim',
  no: 'não',
  pending: 'pendente',
  processing: 'em processamento',
  succeeded: 'concluído',
  partial: 'parcial',
  failed: 'falhou',
  no_data: 'sem dados',
  active: 'ativo',
  inactive: 'inativo',
  basic: 'básica',
  full: 'completa',
  recall: 'chamado de segurança',
};

const SENSITIVE_KEYS = new Set([
  'chassi',
  'chassis',
  'chassi_mascarado',
  'chassis_mascarado',
  'renavam',
  'renavam_mascarado',
]);

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEYS.has(key) || key.endsWith('_mascarado');
}

function translateValue(value: unknown): string {
  const text = String(value);
  return VALUE_TRANSLATIONS[text.trim().toLowerCase()] ?? text;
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
    fipe: 'FIPE',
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
    recall: 'Chamado de segurança',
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
    line: 'Linha',
    group: 'Grupo',
    type: 'Tipo',
    origin: 'Procedência',
    assembly_type: 'Tipo de montagem',
    billed_document_type: 'Documento do faturado',
    importer_document_type: 'Documento do importador',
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
    basic: 'Básica',
    full: 'Completa',
    partial: 'Parcial',
    succeeded: 'Concluído',
    failed: 'Falhou',
    pending: 'Pendente',
    processing: 'Em processamento',
    no_data: 'Sem dados',
    active: 'Ativo',
    inactive: 'Inativo',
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
  if (masked === true) {
    return '-';
  }
  if (value !== null && value !== undefined && value !== '') {
    return translateValue(value);
  }
  return '-';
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
    .map((key) => formatDisplayEntry(key, row[key]))
    .filter((item): item is string => item !== null && item !== '')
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

function pushLabeled(lines: string[], entries: Array<[string, unknown]>): void {
  for (const [label, value] of entries) {
    if (value !== null && value !== undefined && value !== '') {
      lines.push(`${label}: ${displayValue(value)}`);
    }
  }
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

function formatDisplayEntry(key: string, value: unknown): string | null {
  if (isSensitiveKey(key) || value === null || value === undefined || value === '') {
    return null;
  }
  const label = fieldLabel(key);
  if (!label) {
    return null;
  }
  const formatted = key.endsWith('_cents') && Number.isFinite(Number(value))
    ? formatMoney(Number(value))
    : displayValue(value);
  return `${label}: ${formatted}`;
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === '') {
    return '-';
  }
  if (typeof value === 'boolean') {
    return value ? 'sim' : 'não';
  }
  if (typeof value === 'string' || typeof value === 'number') {
    return translateValue(value);
  }
  if (Array.isArray(value)) {
    const items = value.map(displayValue).filter((item) => item !== '-');
    return items.length > 0 ? items.join(', ') : '-';
  }
  if (typeof value === 'object') {
    const items = Object.entries(value as Row)
      .map(([key, entryValue]) => formatDisplayEntry(key, entryValue))
      .filter((item): item is string => item !== null && item !== '');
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
        .filter(([key]) => !skip?.has(key))
        .map(([key, entryValue]) => formatDisplayEntry(key, entryValue))
        .filter((item): item is string => item !== null && item !== '');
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

function pushFipe(lines: string[], value: unknown): void {
  const source = Array.isArray(value) ? value : value && typeof value === 'object' ? [value] : [];
  const items = source.map((entry) => {
    const candidate = asRow(entry);
    const fields: Array<[string, unknown]> = [
      ['Marca', firstValue(candidate.brand, candidate.marca)],
      ['Modelo', firstValue(candidate.model, candidate.modelo)],
      ['Combustível', firstValue(candidate.fuel, candidate.combustivel)],
      ['Pontuação', candidate.score],
      ['Código FIPE', firstValue(candidate.fipe_code, candidate.fipeCode, candidate.codigo_fipe)],
      ['Ano/modelo', firstValue(candidate.model_year, candidate.modelYear, candidate.ano_modelo)],
      ['Valor', firstValue(candidate.value_cents, candidate.valueCents, candidate.average_price_cents, candidate.averagePriceCents)],
      ['Mês de referência', firstValue(candidate.reference_month, candidate.referenceMonth)],
    ];
    return fields
      .filter(([, entryValue]) => entryValue !== null && entryValue !== undefined && entryValue !== '')
      .map(([label, entryValue]) => {
        const formatted = label === 'Valor' && Number.isFinite(Number(entryValue))
          ? formatMoney(Number(entryValue))
          : displayValue(entryValue);
        return `${label}: ${formatted}`;
      })
      .join(' | ');
  }).filter((item) => item !== '');
  if (items.length === 0) {
    return;
  }
  lines.push('', '── FIPE ──', ...items.map((item) => `• ${item}`));
}

function formatPfDetails(row: Row): string {
  const lines = ['Pessoa física — dados completos', '', '── Identificação ──'];
  pushLabeled(lines, [
    ['Nome', row.nome],
    ['CPF', row.cpf],
    ['Situação cadastral', row.situacao_cadastral],
    ['Nascimento', row.nascimento],
    ['Mãe', row.nome_mae],
    ['Sexo', row.sexo],
  ]);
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
      'titulo_eleitor', 'certificado_militar', 'observacoes', 'idade', 'obito',
    ],
  );
  if (details !== '') {
    lines.push('', '── Detalhes cadastrais ──', `• ${details}`);
  }
  return lines.join('\n');
}

function formatCompanyDetails(row: Row): string {
  const lines = ['Pessoa jurídica — dados completos', '', '── Identificação ──'];
  pushLabeled(lines, [
    ['Razão social', row.razao_social],
    ['Nome fantasia', row.nome_fantasia],
    ['CNPJ', row.cnpj],
    ['Situação', row.situacao_cadastral],
    ['CNAE', row.cnae],
  ]);
  const address = addressLine(row.endereco);
  if (address !== '') {
    lines.push('', '── Endereço ──', `• ${address}`);
  }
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
  const lines = ['Telefone — proprietário', '', '── Identificação ──'];
  pushLabeled(lines, [
    ['Número', row.telefone],
    ['Titular', row.titular],
    ['Documento', row.documento],
    ['DDD', row.ddd],
    ['Operadora', row.operadora],
    ['Portabilidade', row.portabilidade],
    ['Localização', row.localizacao],
  ]);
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
  const lines = ['Veículo — dados completos', '', '── Identificação ──'];
  pushLabeled(lines, [
    ['Placa', row.placa],
    ['Renavam', row.renavam_mascarado === true ? null : vehicleNumber(row.renavam, row.renavam_mascarado)],
    ['Chassi', row.chassi_mascarado === true ? null : vehicleNumber(row.chassi, row.chassi_mascarado)],
    ['Marca/modelo', row.marca_modelo],
    ['Ano de fabricação', row.ano_fabricacao],
    ['Ano/modelo', row.ano_modelo],
    ['Cor', row.cor],
    ['Situação', row.situacao],
    ['Proprietário', owner.nome ?? row.nome_proprietario],
    ['Documento do proprietário', owner.documento],
  ]);
  const registrationAddress = addressLine(row.endereco_registro);
  if (registrationAddress !== '') {
    lines.push('', '── Endereço de registro ──', `• ${registrationAddress}`);
  }
  const alertLines = Object.entries(alertas)
    .filter(([key, value]) => key !== 'historico' && !isSensitiveKey(key) && value !== null && value !== undefined && value !== '')
    .map(([key, value]) => formatDisplayEntry(key, value))
    .filter((item): item is string => item !== null && item !== '');
  if (alertLines.length > 0) {
    lines.push('', '── Alertas ──', ...alertLines);
  }
  const history = asList(alertas.historico);
  if (history.length > 0) {
    const historyLines = history.slice(0, 10).map((item) => {
      const entry = asRow(item);
      return Object.entries(entry)
        .map(([key, value]) => formatDisplayEntry(key, value))
        .filter((item): item is string => item !== null && item !== '')
        .join(' | ');
    }).filter((item) => item !== '');
    if (historyLines.length > 0) {
      lines.push('', '── Histórico de alertas ──', ...historyLines.map((item) => `• ${item}`));
    }
    if (history.length > 10) {
      lines.push(`• ... e ${history.length - 10} ocorrência(s) não exibida(s)`);
    }
  }
  const attributes = asRow(row.atributos);
  pushFipe(lines, firstValue(attributes.fipe, attributes.fipe_candidates, attributes.fipeCandidates));
  const details = formatFields(attributes, [
    'registro', 'indicadores', 'renainf', 'renajud', 'siniav', 'leilao', 'recall',
    'comunicacao_venda', 'sale_communication', 'invoiced', 'importation', 'crlv_issued_at',
    'crv_issued_at', 'chassis_remarked', 'chassis_remark_description', 'fuel', 'engine_number',
    'gearbox_number', 'body_type', 'segment', 'subsegment', 'power', 'displacement_cc',
    'axle_count', 'passenger_capacity', 'total_gross_weight', 'max_traction_capacity',
    'issuance_pending', 'alarm', 'alternative_plate', 'submodel', 'version', 'kind', 'line',
    'group', 'origin', 'nationality', 'assembly_type', 'billed_document_type', 'importer_document_type',
  ]);
  if (details !== '') {
    lines.push('', '── Detalhes do veículo ──', ...details.split(' | ').map((item) => `• ${item}`));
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

function formatProviderData(value: unknown, depth = 0): string[] {
  if (depth > 5 || value === null || value === undefined) {
    return [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => {
      const nested = formatProviderData(item, depth + 1);
      if (nested.length === 0) {
        return [`${'  '.repeat(depth)}• ${displayValue(item)}`];
      }
      return [`${'  '.repeat(depth)}• Item ${index + 1}`, ...nested];
    });
  }
  if (typeof value !== 'object') {
    return [`${'  '.repeat(depth)}${displayValue(value)}`];
  }
  return Object.entries(value as Row).flatMap(([key, item]) => {
    if (item === null || item === undefined || item === '') {
      return [];
    }
    const label = fieldLabel(key) ?? key
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^./, (character) => character.toLocaleUpperCase('pt-BR'));
    if (typeof item === 'object') {
      const nested = formatProviderData(item, depth + 1);
      return nested.length > 0
        ? [`${'  '.repeat(depth)}${label}:`, ...nested]
        : [];
    }
    return [`${'  '.repeat(depth)}${label}: ${displayValue(item)}`];
  });
}

function formatCpfCnpjDetails(row: Row): string {
  const lines = [
    String(row.module_label ?? (row.provider === 'apibrasil' ? 'Consulta APIBrasil' : `Consulta CPF.CNPJ API (#${row.package_id ?? '?'})`)),
    '',
  ];
  if (row.document) {
    lines.push(`Documento consultado: ${displayValue(row.document)}`);
  }
  const providerData = row.provider === 'apibrasil' ? omitPdfLinks(row.data) : row.data;
  const data = formatProviderData(providerData);
  lines.push('', '── Resultado ──', ...(data.length > 0 ? data : ['Sem dados para exibir.']));
  return lines.join('\n');
}

function formatDetails(payload: unknown): string {
  const row = asRow(payload);
  if (row.provider === 'cpfcnpj' || row.provider === 'apibrasil') {
    return formatCpfCnpjDetails(row);
  }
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
  input: QueryInput,
): Promise<void> {
  if (ctx.chat?.type !== 'private') {
    await ctx.reply('Por segurança, consultas e resultados com dados pessoais só podem ser enviados no chat privado do bot.');
    return;
  }
  const tgUser = ctx.from;
  if (!tgUser) {
    await ctx.reply('Não foi possível identificar sua conta do Telegram.');
    return;
  }
  try {
    const access = await ensureAccess(tgUser);
    if (!access.ok || !access.user) {
      await ctx.reply(access.message);
      return;
    }
    const price = await resolvePrice(store, input.entity, input.keyType, input.mode ?? 'basic', input.moduleKey);
    const balance = await getWalletBalance(store, String(access.user.id));
    await writeState(sessionKey(ctx.chat.id, tgUser.id), tgUser.id, 'query_confirmation', {
      confirmation_encrypted: await encryptText(JSON.stringify({
        input,
        expectedPriceCents: price.priceCents,
      })),
    });
    const missing = Math.max(0, price.priceCents - balance);
    const balanceInfo = missing > 0
      ? `Saldo atual: ${formatMoney(balance)} (faltam ${formatMoney(missing)}).`
      : `Saldo atual: ${formatMoney(balance)}.`;
    await ctx.reply([
      `Consulta: ${price.moduleLabel}`,
      `Valor máximo: ${formatMoney(price.priceCents)}`,
      balanceInfo,
      'Ao confirmar, você autoriza a consulta e o débito desse valor.',
      'Resultados válidos em cache não são cobrados.',
      'Deseja continuar?',
    ].join('\n'), { reply_markup: kbQueryConfirmation() });
  } catch (error) {
    console.error('Falha ao preparar confirmação de preço da consulta', error);
    await ctx.reply(
      `Não foi possível confirmar o preço: ${error instanceof Error ? error.message : 'erro interno'}. Nenhuma consulta foi executada.`,
    );
  }
}

interface QueryInput {
  entity: string;
  keyType: string;
  keyValue: string;
  mode?: 'basic' | 'full';
  moduleKey?: string;
  inputs?: Row;
}

function parsePendingQueryConfirmation(serialized: string): { input: QueryInput; expectedPriceCents: number } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const confirmation = parsed as Row;
  const rawInput = confirmation.input;
  const expectedPriceCents = Number(confirmation.expectedPriceCents);
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)
    || !Number.isSafeInteger(expectedPriceCents) || expectedPriceCents < 0) {
    return null;
  }
  const queryInput = rawInput as Row;
  if (typeof queryInput.entity !== 'string'
    || typeof queryInput.keyType !== 'string'
    || typeof queryInput.keyValue !== 'string'
    || (queryInput.mode !== undefined && queryInput.mode !== 'basic' && queryInput.mode !== 'full')
    || (queryInput.moduleKey !== undefined && typeof queryInput.moduleKey !== 'string')
    || (queryInput.inputs !== undefined
      && (!queryInput.inputs || typeof queryInput.inputs !== 'object' || Array.isArray(queryInput.inputs)))) {
    return null;
  }
  return {
    input: {
      entity: queryInput.entity,
      keyType: queryInput.keyType,
      keyValue: queryInput.keyValue,
      mode: queryInput.mode as QueryInput['mode'],
      moduleKey: queryInput.moduleKey as string | undefined,
      inputs: queryInput.inputs as Row | undefined,
    },
    expectedPriceCents,
  };
}

async function startConfirmedQuery(
  ctx: ReplyContext,
  input: QueryInput,
  expectedPriceCents: number,
): Promise<void> {
  const definition = publicQueryFor(input.entity, input.keyType, input.mode ?? 'basic', input.moduleKey);
  if (definition && isAsyncQuery(definition)) {
    await ctx.reply(`${definition.label}: consulta recebida. Pode levar alguns minutos; enviarei o resultado neste chat.`);
    const task = executeAndReply(ctx, input, expectedPriceCents).catch(async (error: unknown) => {
      console.error('Falha ao concluir consulta assíncrona', error);
      await ctx.reply(
        'Ocorreu uma falha ao finalizar a consulta. Confira o histórico e o saldo antes de tentar novamente; se necessário, contate o suporte.',
      );
    });
    const runtime = globalThis as typeof globalThis & {
      EdgeRuntime?: { waitUntil(promise: Promise<unknown>): void };
    };
    if (runtime.EdgeRuntime) {
      runtime.EdgeRuntime.waitUntil(task);
    } else {
      await task;
    }
    return;
  }
  await executeAndReply(ctx, input, expectedPriceCents);
}

async function executeAndReply(
  ctx: ReplyContext,
  input: QueryInput,
  expectedPriceCents?: number,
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
      inputs: input.inputs,
      expectedPriceCents,
    });
  } catch (error) {
    if (error instanceof QueryPriceChangedError) {
      await runAndReply(ctx, input);
      return;
    }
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
    const refundStatus = Number(query.charged_cents ?? 0) === 0
      ? 'O valor reservado foi estornado.'
      : 'O estorno não foi confirmado; o suporte foi notificado. Não tente novamente antes da regularização.';
    await ctx.reply(`Consulta falhou: ${query.error || 'erro desconhecido'}. ${refundStatus}`, { reply_markup: await kbMain() });
    return;
  }
  const result = await store.selectById('query_results', query.id, 'query_id');
  const normalized: Row = (result?.normalized_json as Row) ?? {};
  const fileUrl = getApiBrasilPdfUrl(normalized);
  let details = formatDetails(normalized);
  if (fileUrl) {
    const data = asRow(normalized.data);
    const plate = typeof data.placa === 'string' ? ` • Placa ${data.placa}` : '';
    const moduleLabel = String(normalized.module_label ?? 'consulta');
    const caption = normalized.module_key === 'documento-crlv-ba'
      ? `CRLV da Bahia${plate}`
      : `Documento PDF • ${moduleLabel}`;
    try {
      await ctx.replyWithDocument(fileUrl, { caption });
    } catch (error) {
      console.error('Falha ao enviar PDF pelo Telegram', { queryId: query.id, error });
      await ctx.reply(`Não foi possível anexar o PDF. Baixe o documento pelo link seguro da APIBrasil:\n${fileUrl}`);
    }
  } else if (normalized.module_key === 'documento-crlv-ba') {
    details += '\n\nO provedor não retornou o arquivo PDF do CRLV.';
  }
  const balance = await getWalletBalance(store, String(user.id));
  const pages = paginateText(
    `${details}\n\nCobrança: ${formatMoney(Number(query.charged_cents ?? 0))}\nSaldo: ${formatMoney(balance)}.`,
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
  if (ctx.chat?.type !== 'private') {
    await ctx.reply('Por segurança, solicite seus dados no chat privado do bot.');
    return;
  }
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
  let callbackAnswered = false;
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
          `PIX gerado. ${packagePaymentSummary(Number(pix.amount_cents), Number(pix.credit_cents))}.`,
          'Os créditos serão adicionados após a confirmação do pagamento.',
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
    if (data.startsWith('group:')) {
      if (ctx.chat?.type !== 'private') {
        await ctx.reply('Por segurança, consultas só podem ser iniciadas no chat privado do bot.');
        return;
      }
      const access = await ensureAccess(tgUser);
      if (!access.ok) {
        await ctx.reply(access.message);
        return;
      }
      const groupOrder = Number(data.slice('group:'.length));
      const modules = await activeModules(store);
      const group = modules.find((module) => module.groupOrder === groupOrder);
      if (!group) {
        await ctx.reply('Grupo de consultas não encontrado.');
        return;
      }
      await ctx.reply(`Escolha uma consulta em ${group.group}:`, { reply_markup: await kbGroup(groupOrder) });
      return;
    }
    if (data === 'query:cancel') {
      const pending = await readState(key);
      if (pending.state !== 'query_confirmation') {
        await ctx.editMessageReplyMarkup().catch((error: unknown) => {
          console.error('Falha ao remover teclado de cancelamento expirado', error);
        });
        await ctx.reply('Escolha uma consulta:', { reply_markup: await kbMain() });
        return;
      }
      await clearState(key);
      await ctx.editMessageReplyMarkup().catch((error: unknown) => {
        console.error('Falha ao remover teclado de confirmação cancelada', error);
      });
      await ctx.reply('Consulta cancelada. Nenhum valor foi cobrado.', { reply_markup: await kbMain() });
      return;
    }
    if (data === 'query:confirm') {
      if (ctx.chat?.type !== 'private') {
        await ctx.reply('Por segurança, consultas só podem ser iniciadas no chat privado do bot.');
        return;
      }
      const access = await ensureAccess(tgUser);
      if (!access.ok) {
        await clearState(key);
        await ctx.reply(access.message);
        return;
      }
      const pending = await readState(key);
      if (pending.state !== 'query_confirmation') {
        await ctx.editMessageReplyMarkup().catch((error: unknown) => {
          console.error('Falha ao remover teclado de confirmação expirado', error);
        });
        await ctx.reply('Escolha uma consulta:', { reply_markup: await kbMain() });
        return;
      }
      const decrypted = await decryptText(String(pending.data.confirmation_encrypted ?? ''));
      const confirmation = decrypted ? parsePendingQueryConfirmation(decrypted) : null;
      if (!confirmation) {
        await clearState(key);
        await ctx.reply('A confirmação expirou ou não pôde ser recuperada. Inicie novamente pelo menu.');
        return;
      }
      await clearState(key);
      await ctx.editMessageReplyMarkup().catch((error: unknown) => {
        console.error('Falha ao remover teclado de confirmação utilizado', error);
      });
      await ctx.answerCallbackQuery({ text: 'Preço confirmado. Iniciando consulta.' });
      callbackAnswered = true;
      await startConfirmedQuery(ctx, confirmation.input, confirmation.expectedPriceCents);
      return;
    }
    if (data === 'module:cancel') {
      await clearState(key);
      await ctx.reply('Consulta cancelada.', { reply_markup: await kbMain() });
      return;
    }
    if (data.startsWith('module:')) {
      if (ctx.chat?.type !== 'private') {
        await ctx.reply('Por segurança, consultas só podem ser iniciadas no chat privado do bot.');
        return;
      }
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
      await writeState(key, tgUser.id, 'module_input', {
        module_key: moduleKey,
        inputs_encrypted: await encryptText('{}'),
      });
      await ctx.reply(modulePrompt(module), { reply_markup: kbCancelModule() });
      return;
    }
    if (data.startsWith('detail:')) {
      if (ctx.chat?.type !== 'private') {
        await ctx.reply('Por segurança, resultados só podem ser exibidos no chat privado do bot.');
        return;
      }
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
    if (!callbackAnswered) {
      await ctx.answerCallbackQuery();
    }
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
    if (['detected_cpf', 'detected_cnpj', 'detected_plate'].includes(detected.state)) {
      const access = await ensureAccess(tgUser);
      if (!access.ok) {
        await ctx.reply(access.message);
        return;
      }
      await clearState(key);
      const entity = detected.state === 'detected_cpf' ? 'PF' : detected.state === 'detected_cnpj' ? 'EMPRESA' : 'VEICULO';
      const keyType = detected.state === 'detected_cpf' ? 'cpf' : detected.state === 'detected_cnpj' ? 'cnpj' : 'placa';
      await runAndReply(ctx, {
        entity,
        keyType,
        keyValue: detected.data.value,
        mode: 'full',
        moduleKey: publicModuleKey(entity, keyType),
      });
      return;
    }
    await writeState(key, tgUser.id, detected.state, detected.data);
    await ctx.reply(detected.message, detected.keyboard ? { reply_markup: detected.keyboard } : undefined);
    return;
  }

  if (state === 'module_input') {
    const moduleKey = String(data.module_key ?? '');
    const module = (await activeModules(store)).find((item) => item.moduleKey === moduleKey);
    if (!module) {
      await clearState(key);
      await ctx.reply('Módulo não encontrado ou inativo.');
      return;
    }
    const access = await ensureAccess(tgUser);
    if (!access.ok) {
      await ctx.reply(access.message);
      return;
    }
    if (module.inputFields.length === 0) {
      await clearState(key);
      await ctx.reply('Não há campos de entrada configurados para esta consulta.');
      return;
    }
    const encryptedInputs = String(data.inputs_encrypted ?? '');
    const decryptedInputs = await decryptText(encryptedInputs);
    if (!decryptedInputs) {
      await clearState(key);
      await ctx.reply('A sessão da consulta expirou. Inicie novamente pelo menu.');
      return;
    }
    let inputs: Row;
    try {
      inputs = JSON.parse(decryptedInputs) as Row;
    } catch {
      await clearState(key);
      await ctx.reply('Não foi possível recuperar esta consulta. Inicie novamente pelo menu.');
      return;
    }
    const nextField = module.inputFields.find((item) => !(item.key in inputs));
    if (!nextField) {
      await clearState(key);
      await ctx.reply('Esta consulta já foi respondida. Inicie novamente pelo menu.');
      return;
    }
    if (nextField.optional && text.trim() === '-') {
      inputs[nextField.key] = null;
    } else {
      try {
        inputs[nextField.key] = validateQueryInputField(nextField, text);
      } catch (error) {
        await ctx.reply(`${error instanceof Error ? error.message : 'Valor inválido.'} Tente novamente.`, {
          reply_markup: kbCancelModule(),
        });
        return;
      }
    }
    const followingFieldIndex = module.inputFields.findIndex((item) => !(item.key in inputs));
    if (followingFieldIndex >= 0) {
      await writeState(key, tgUser.id, 'module_input', {
        module_key: moduleKey,
        inputs_encrypted: await encryptText(JSON.stringify(inputs)),
      });
      await ctx.reply(modulePrompt(module, followingFieldIndex), { reply_markup: kbCancelModule() });
      return;
    }
    await clearState(key);
    const primaryField = module.inputFields[0]!;
    const keyValue = String(inputs[primaryField.key] ?? '');
    await runAndReply(ctx, {
      entity: module.entity,
      keyType: module.keyType,
      keyValue,
      inputs,
      mode: module.mode,
      moduleKey,
    });
    return;
  }

  if (state === 'query_confirmation') {
    await ctx.reply('Use os botões para confirmar ou cancelar a consulta.', {
      reply_markup: kbQueryConfirmation(),
    });
    return;
  }

  await clearState(key);
  await ctx.reply('Escolha uma consulta:', { reply_markup: await kbMain() });
});

const handleUpdate = webhookCallback(bot, 'std/http');

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') {
    return Response.json({ ok: false, error: 'method not allowed' }, { status: 405 });
  }
  const secret = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
  if (!secret || secret !== config.telegram.webhookSecret || config.telegram.webhookSecret === 'change-me') {
    return Response.json({ ok: false, error: 'invalid secret' }, { status: 401 });
  }
  try {
    validateRuntime('telegram');
  } catch (error) {
    console.error('Telegram runtime configuration invalid', error);
    return Response.json({ ok: false, error: 'bot configuration invalid' }, { status: 503 });
  }
  try {
    return await handleUpdate(request);
  } catch (error) {
    return Response.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, { status: 503 });
  }
});
