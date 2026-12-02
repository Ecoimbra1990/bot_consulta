import { decryptText, encryptText, sha256Hex } from './crypto.ts';
import { notifyAdminSafely } from './alerts.ts';
import * as validators from './validators.ts';
import { onlyDigits } from './validators.ts';
import { maskValue } from './masking.ts';
import { checkRateLimit } from './rate-limit.ts';
import { publicQueryFor, type QueryInputField } from './modules.ts';
import {
  ApiBrasilAdapter,
  CpfCnpjAdapter,
  cpfCnpjResponseData,
  CPF_CNPJ_RESPONSE_FORMAT_VERSION,
  type QueryProvider,
} from './provider.ts';
import { assertSafeMargin, resolvePrice, type QueryMode } from './pricing.ts';
import { getRuntimeSettings } from './settings.ts';
import type { ProviderResult, Row, Store } from './types.ts';
import { creditWallet, debitWallet, InsufficientBalanceError } from './wallet.ts';

function maskKey(keyType: string, value: string): string {
  return maskValue(keyType, value);
}

function validate(entityInput: string, keyTypeInput: string, keyValueInput: string): { entity: string; keyType: string; keyValue: string } {
  const entity = String(entityInput || '').toUpperCase();
  const keyType = String(keyTypeInput || '').toLowerCase();
  let keyValue = String(keyValueInput || '').trim();
  const { isValidCpf, isValidCnpj, isValidPlate, isValidRenavam, isValidPhone, normalizeCnpj, normalizePhone, normalizePlate } = validators;

  if (entity === 'PF') {
    if (keyType !== 'cpf' || !isValidCpf(keyValue)) {
      throw new Error('CPF inválido');
    }
    return { entity, keyType, keyValue: onlyDigits(keyValue) };
  }
  if (entity === 'EMPRESA') {
    if (keyType !== 'cnpj' || !isValidCnpj(keyValue)) {
      throw new Error('CNPJ inválido');
    }
    return { entity, keyType, keyValue: normalizeCnpj(keyValue) };
  }
  if (entity === 'DOCUMENTO' && keyType === 'cpf_cnpj') {
    if (isValidCpf(keyValue)) {
      return { entity, keyType, keyValue: onlyDigits(keyValue) };
    }
    if (isValidCnpj(keyValue)) {
      return { entity, keyType, keyValue: normalizeCnpj(keyValue) };
    }
    throw new Error('Informe um CPF ou CNPJ válido');
  }
  if (entity === 'VEICULO') {
    if (keyType === 'placa') {
      keyValue = normalizePlate(keyValue);
      if (!isValidPlate(keyValue)) {
        throw new Error('Placa inválida');
      }
      return { entity, keyType, keyValue };
    }
    if (keyType === 'renavam') {
      keyValue = onlyDigits(keyValue);
      if (!isValidRenavam(keyValue)) {
        throw new Error('Renavam inválido');
      }
      return { entity, keyType, keyValue };
    }
    if (keyType === 'cpf') {
      keyValue = onlyDigits(keyValue);
      if (!isValidCpf(keyValue)) {
        throw new Error('CPF inválido');
      }
      return { entity, keyType, keyValue };
    }
    throw new Error('Tipo de consulta veicular inválido');
  }
  if (entity === 'TELEFONE' && keyType === 'telefone') {
    keyValue = normalizePhone(keyValue);
    if (!isValidPhone(keyValue)) {
      throw new Error('Telefone inválido. Informe DDD e número.');
    }
    return { entity, keyType, keyValue };
  }
  if (entity === 'NIS' && keyType === 'nis') {
    keyValue = onlyDigits(keyValue);
    if (keyValue.length !== 11) {
      throw new Error('NIS inválido. Informe os 11 dígitos.');
    }
    return { entity, keyType, keyValue };
  }
  throw new Error('Entidade inválida');
}

export function validateQueryInputField(field: QueryInputField, value: unknown): string {
  const raw = String(value ?? '').trim();
  const digits = onlyDigits(raw);
  switch (field.type) {
    case 'cpf':
      if (!validators.isValidCpf(digits)) throw new Error('CPF inválido');
      return digits;
    case 'cnpj':
      if (!validators.isValidCnpj(raw)) throw new Error('CNPJ inválido');
      return validators.normalizeCnpj(raw);
    case 'cpf_cnpj': {
      if (validators.isValidCpf(digits)) return digits;
      const normalizedCnpj = validators.normalizeCnpj(raw);
      if (validators.isValidCnpj(normalizedCnpj)) return normalizedCnpj;
      throw new Error('Informe um CPF ou CNPJ válido');
    }
    case 'plate': {
      const normalized = validators.normalizePlate(raw);
      if (!validators.isValidPlate(normalized)) throw new Error('Placa inválida. Use ABC1234 ou ABC1D23.');
      return normalized;
    }
    case 'renavam':
      if (!validators.isValidRenavam(digits)) throw new Error('RENAVAM inválido');
      return digits;
    case 'phone': {
      const normalized = validators.normalizePhone(raw);
      if (!validators.isValidPhone(normalized)) throw new Error('Telefone inválido. Informe DDD e número.');
      return normalized;
    }
    case 'nis':
      if (!validators.isValidNis(digits)) throw new Error('NIS inválido. Confira os 11 dígitos e o dígito verificador.');
      return digits;
    case 'uf': {
      const normalized = raw.toLocaleUpperCase('pt-BR');
      if (!/^[A-Z]{2}$/.test(normalized)) throw new Error('Informe a sigla de UF com duas letras.');
      return normalized;
    }
    case 'trf_region':
      if (!/^[1-6]$/.test(raw)) throw new Error('Informe uma região do TRF entre 1 e 6.');
      return raw;
    case 'date': {
      const date = raw.replace(/[.-]/g, '/');
      const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(date);
      if (match) {
        const [, day, month, year] = match;
        const parsed = new Date(Number(year), Number(month) - 1, Number(day));
        if (parsed.getFullYear() === Number(year) && parsed.getMonth() === Number(month) - 1 && parsed.getDate() === Number(day)) {
          return `${day}/${month}/${year}`;
        }
      }
      const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
      if (isoMatch) {
        const [, year, month, day] = isoMatch;
        const parsed = new Date(Number(year), Number(month) - 1, Number(day));
        if (parsed.getFullYear() === Number(year) && parsed.getMonth() === Number(month) - 1 && parsed.getDate() === Number(day)) {
          return `${day}/${month}/${year}`;
        }
      }
      throw new Error('Data inválida. Use DD/MM/AAAA.');
    }
    case 'text':
      if (!raw || raw.length > 120 || [...raw].some((character) => {
        const code = character.charCodeAt(0);
        return code < 32 || code === 127;
      })) {
        throw new Error(`Informe ${field.label.toLocaleLowerCase('pt-BR')} (até 120 caracteres).`);
      }
      return raw;
    case 'choice': {
      const normalize = (value: string) => value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLocaleLowerCase('pt-BR')
        .replace(/\s+/g, ' ');
      const choice = field.options?.find((option) =>
        normalize(option.label) === normalize(raw) || normalize(option.value) === normalize(raw));
      if (!choice) {
        const options = field.options?.map((option) => option.label).join(', ') ?? '';
        throw new Error(`Tipo de certidão inválido. Escolha uma opção: ${options}.`);
      }
      return choice.value;
    }
    case 'municipality': {
      const normalized = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const match = /^(.+)-([A-Za-z]{2})$/.exec(normalized);
      const city = match?.[1]?.trim().replace(/\s+/g, ' ');
      if (!match || !city || !/^[A-Za-z][A-Za-z .'-]*$/.test(city)) {
        throw new Error('Informe o município no formato Cidade-UF, por exemplo Sao Paulo-SP.');
      }
      return `${city}-${match[2].toUpperCase()}`;
    }
  }
}

function validateModuleInputs(definition: NonNullable<ReturnType<typeof publicQueryFor>>, values: Row): Row {
  const normalized: Row = {};
  for (const field of definition.inputFields) {
    const raw = values[field.key];
    if ((raw === undefined || raw === null || raw === '') && field.optional) {
      continue;
    }
    if (raw === undefined || raw === null || raw === '') {
      throw new Error(`${field.label} é obrigatório`);
    }
    normalized[field.key] = validateQueryInputField(field, raw);
  }
  return normalized;
}

async function callProvider(
  provider: QueryProvider,
  definition: NonNullable<ReturnType<typeof publicQueryFor>>,
  inputs: Row,
  idempotencyKey: string,
): Promise<ProviderResult> {
  if (provider.name === 'cpfcnpj') {
    const primaryField = definition.inputFields[0];
    return provider.queryModule(definition, primaryField ? String(inputs[primaryField.key] ?? '') : '');
  }
  return provider.queryModule(definition, inputs, idempotencyKey);
}

function isRecord(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function normalizeCachedCpfCnpjResult(
  cached: Row,
  definition: NonNullable<ReturnType<typeof publicQueryFor>>,
  keyValue: string,
): Promise<Row> {
  const previous = isRecord(cached.normalized_json) ? cached.normalized_json : {};
  if (previous.response_format_version === CPF_CNPJ_RESPONSE_FORMAT_VERSION) {
    return previous;
  }
  if (definition.packageId === undefined) {
    throw new Error('Pacote CPF.CNPJ ausente ao migrar resultado em cache.');
  }
  const rawJson = await decryptText(String(cached.raw_encrypted ?? ''));
  if (!rawJson) {
    throw new Error('Não foi possível decifrar a resposta CPF.CNPJ armazenada em cache.');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(rawJson);
  } catch {
    throw new Error('Resposta CPF.CNPJ armazenada em cache inválida.');
  }
  if (!isRecord(raw)) {
    throw new Error('Resposta CPF.CNPJ armazenada em cache inválida.');
  }
  return {
    ...previous,
    provider: previous.provider ?? 'cpfcnpj',
    entity: previous.entity ?? definition.entity,
    module_key: previous.module_key ?? definition.moduleKey,
    module_label: previous.module_label ?? definition.label,
    package_id: previous.package_id ?? definition.packageId,
    document: previous.document ?? keyValue,
    data: cpfCnpjResponseData(raw, definition.packageId),
    response_format_version: CPF_CNPJ_RESPONSE_FORMAT_VERSION,
  };
}

export interface RunQueryInput {
  userId: string;
  entity: string;
  keyType: string;
  keyValue: string;
  mode?: QueryMode;
  moduleKey?: string;
  inputs?: Row;
  expectedPriceCents?: number;
  provider?: QueryProvider;
}

export class QueryPriceChangedError extends Error {
  constructor(readonly currentPriceCents: number) {
    super('O preço desta consulta mudou desde a confirmação.');
    this.name = 'QueryPriceChangedError';
  }
}

export async function runQuery(store: Store, input: RunQueryInput): Promise<Row> {
  const publicQuery = publicQueryFor(input.entity, input.keyType, input.mode ?? 'basic', input.moduleKey);
  if (!publicQuery) {
    throw new Error('Consulta não disponível');
  }
  const mode = publicQuery.mode;
  const validated = validate(input.entity, input.keyType, input.keyValue);
  const rawInputs = { ...(input.inputs ?? {}) };
  const primaryField = publicQuery.inputFields[0];
  if (primaryField && rawInputs[primaryField.key] === undefined) {
    rawInputs[primaryField.key] = validated.keyValue;
  }
  const canonicalInputs = validateModuleInputs(publicQuery, rawInputs);
  if (primaryField && canonicalInputs[primaryField.key] !== validated.keyValue) {
    throw new Error(`O campo ${primaryField.label} não corresponde ao valor principal informado`);
  }
  const keyValue = String(canonicalInputs[primaryField?.key ?? ''] ?? validated.keyValue);
  const { entity, keyType } = validated;
  if (!(await checkRateLimit(store, 'query', input.userId))) {
    throw new PermissionError('Limite de consultas por minuto excedido');
  }
  const cacheModuleKey = publicQuery.provider === 'apibrasil' ? publicQuery.moduleKey : input.moduleKey ?? '';
  const inputHash = publicQuery.provider === 'apibrasil' ? `:${JSON.stringify(canonicalInputs)}` : '';
  const keyHash = await sha256Hex(`${input.userId}:${entity}:${keyType}:${mode}:${cacheModuleKey}:${keyValue}${inputHash}`);
  const price = await resolvePrice(store, entity, keyType, mode, input.moduleKey);
  if (input.expectedPriceCents !== undefined && input.expectedPriceCents !== price.priceCents) {
    throw new QueryPriceChangedError(price.priceCents);
  }
  assertSafeMargin(price);
  const now = new Date().toISOString();
  const cached = await store.selectById('query_cache', keyHash, 'key_hash');
  if (cached && !cached.is_mock && cached.expires_at && new Date(cached.expires_at).getTime() > Date.now()) {
    const query = await store.insert('queries', {
      user_id: input.userId,
      entity,
      key_type: keyType,
      key_hash: keyHash,
      key_masked: maskKey(keyType, keyValue),
      provider: 'cache',
      status: 'pending',
      cost_cents: 0,
      charged_cents: 0,
      module_key: cached.module_key ?? null,
      error: null,
      created_at: now,
    });
    try {
      let normalizedJson = cached.normalized_json;
      if (publicQuery.provider === 'cpfcnpj') {
        normalizedJson = await normalizeCachedCpfCnpjResult(cached, publicQuery, keyValue);
        if (normalizedJson !== cached.normalized_json) {
          await store.upsert(
            'query_cache',
            { key_hash: keyHash, normalized_json: normalizedJson },
            'key_hash',
          );
        }
      }
      await store.upsert(
        'query_results',
        {
          query_id: query.id,
          raw_encrypted: cached.raw_encrypted,
          normalized_json: normalizedJson,
          fetched_at: now,
        },
        'query_id',
      );
      const completed = await store.update('queries', query.id, { status: 'completed' });
      if (!completed) {
        throw new Error('Consulta não encontrada para finalizar o resultado em cache.');
      }
      return completed;
    } catch (error) {
      console.error('Falha ao carregar o resultado em cache', { queryId: query.id, error });
      try {
        await store.remove('query_results', query.id, 'query_id');
      } catch (cleanupError) {
        console.error('Falha ao remover resultado em cache incompleto', { queryId: query.id, cleanupError });
        await notifyAdminSafely(`Falha ao remover resultado em cache incompleto da consulta ${query.id}.`);
      }
      let failureStateConfirmed = false;
      try {
        failureStateConfirmed = Boolean(await store.update('queries', query.id, {
          status: 'failed',
          error: 'Não foi possível carregar o resultado em cache.',
          charged_cents: 0,
        }));
      } catch (updateError) {
        console.error('Falha ao registrar erro no resultado em cache', { queryId: query.id, updateError });
      }
      if (!failureStateConfirmed) {
        await notifyAdminSafely(`Não foi possível registrar a consulta ${query.id} após falha do cache.`);
      }
      throw new Error('Não foi possível carregar o resultado em cache. Tente novamente.');
    }
  }

  const query = await store.insert('queries', {
    user_id: input.userId,
    entity,
    key_type: keyType,
    key_hash: keyHash,
    key_masked: maskKey(keyType, keyValue),
    provider: null,
    status: 'pending',
    cost_cents: price.costCents,
    charged_cents: price.priceCents,
    module_key: price.moduleKey,
    error: null,
    created_at: now,
  });

  const refund = async (reason: string): Promise<Row> => {
    let refundError: unknown;
    let adminNotified = false;
    try {
      await creditWallet(store, {
        userId: input.userId,
        amountCents: price.priceCents,
        reference: `refund:${query.id}`,
        description: 'Estorno de consulta não concluída',
        metadata: { query_id: query.id, reason },
      }, 'refund');
    } catch (error) {
      try {
        const transaction = await store.selectOne('wallet_transactions', {
          eq: { reference: `refund:${query.id}` },
        });
        const refundConfirmed = transaction
          && String(transaction.user_id) === input.userId
          && Number(transaction.amount_cents) === price.priceCents
          && transaction.kind === 'refund';
        if (refundConfirmed) {
          console.warn('Estorno confirmado no razão após erro de resposta da carteira', { queryId: query.id });
        } else {
          refundError = error;
        }
      } catch (verificationError) {
        refundError = verificationError;
        console.error('Não foi possível confirmar o estorno da consulta', {
          queryId: query.id,
          error,
          verificationError,
        });
      }
      if (refundError) {
        console.error('Falha ao estornar saldo da consulta', { queryId: query.id, error });
        adminNotified = await notifyAdminSafely(
          `Falha no estorno da consulta ${query.id}. Valor: ${price.priceCents} centavos. Verifique a carteira.`,
        );
      }
    }
    try {
      await store.remove('query_results', query.id, 'query_id');
    } catch (error) {
      console.error('Falha ao remover resultado de consulta não concluída', { queryId: query.id, error });
      await notifyAdminSafely(`Falha ao remover o resultado não concluído da consulta ${query.id}.`);
    }
    const errorMessage = refundError
      ? `${reason}. Estorno pendente; ${adminNotified ? 'o suporte foi notificado.' : 'entre em contato com o suporte.'}`
      : reason;
    try {
      const updated = await store.update('queries', query.id, {
        status: 'failed',
        error: errorMessage.slice(0, 1000),
        charged_cents: refundError ? price.priceCents : 0,
        provider: null,
      });
      if (!updated) {
        throw new Error('Consulta não encontrada para atualizar após falha.');
      }
      return updated;
    } catch (error) {
      console.error('Falha ao registrar o estado final da consulta', { queryId: query.id, error });
      const adminNotified = await notifyAdminSafely(
        `Falha ao registrar a consulta ${query.id} após tentativa de estorno.`,
      );
      throw new Error(
        `A consulta falhou e não foi possível confirmar o estado do estorno. ${adminNotified ? 'O suporte foi notificado.' : 'Entre em contato com o suporte.'}`,
      );
    }
  };

  try {
    await debitWallet(store, {
      userId: input.userId,
      amountCents: price.priceCents,
      reference: `query:${query.id}`,
      description: `Consulta ${price.moduleKey}`,
      metadata: { query_id: query.id, module_key: price.moduleKey, mode },
    });
  } catch (error) {
    if (error instanceof InsufficientBalanceError) {
      await store.update('queries', query.id, { status: 'failed', error: error.message, charged_cents: 0 });
      throw error;
    } else {
      try {
        const debit = await store.selectOne('wallet_transactions', { eq: { reference: `query:${query.id}` } });
        if (debit) {
          return refund('Falha ao confirmar a reserva de saldo; a consulta não foi enviada ao provedor');
        }
        await store.update('queries', query.id, {
          status: 'failed',
          error: 'Não foi possível reservar o saldo da consulta.',
          charged_cents: 0,
        });
      } catch (verificationError) {
        console.error('Não foi possível confirmar a reserva da consulta', { queryId: query.id, verificationError });
        await notifyAdminSafely(`Não foi possível confirmar a reserva da consulta ${query.id}. Verifique a carteira.`);
        throw new Error('Não foi possível confirmar a reserva de saldo. Confira o histórico antes de tentar novamente.');
      }
    }
    throw new Error('Não foi possível reservar o saldo para a consulta. Tente novamente.');
  }

  let result: ProviderResult;
  try {
    const provider = input.provider ?? (publicQuery.provider === 'apibrasil' ? new ApiBrasilAdapter() : new CpfCnpjAdapter());
    result = await callProvider(provider, publicQuery, canonicalInputs, query.id);
  } catch (error) {
    return refund(error instanceof Error ? error.message : 'Falha de comunicação com o provedor');
  }
  if (!result.ok) {
    return refund(result.error || 'Erro no provedor');
  }

  const normalized = { ...result.normalized, module_label: price.moduleLabel };
  let rawEncrypted: string;
  let completedQuery: Row;
  try {
    rawEncrypted = await encryptText(JSON.stringify(result.raw));
    await store.upsert(
      'query_results',
      { query_id: query.id, raw_encrypted: rawEncrypted, normalized_json: normalized, fetched_at: now },
      'query_id',
    );
    const updated = await store.update('queries', query.id, {
      status: 'completed',
      provider: result.provider,
      cost_cents: result.cost_cents || price.costCents,
      charged_cents: price.priceCents,
      module_key: price.moduleKey,
      error: null,
    });
    if (!updated) {
      throw new Error('Consulta não encontrada para finalizar.');
    }
    completedQuery = updated;
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Falha ao armazenar o resultado';
    return refund(`Falha ao salvar o resultado da consulta: ${reason}`);
  }
  if (!result.raw?.mock) {
    try {
      const settings = await getRuntimeSettings(store);
      await store.upsert(
        'query_cache',
        {
          key_hash: keyHash,
          entity,
          key_type: keyType,
          module_key: price.moduleKey,
          raw_encrypted: rawEncrypted,
          normalized_json: normalized,
          is_mock: false,
          expires_at: new Date(Date.now() + settings.query_cache_ttl_seconds * 1000).toISOString(),
          created_at: now,
        },
        'key_hash',
      );
    } catch (error) {
      console.warn('Falha ao gravar cache da consulta', error);
    }
  }
  return completedQuery;
}

export class PermissionError extends Error {}
