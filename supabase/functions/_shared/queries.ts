import { encryptText, sha256Hex } from './crypto.ts';
import * as validators from './validators.ts';
import { onlyDigits } from './validators.ts';
import { maskValue } from './masking.ts';
import { checkRateLimit } from './rate-limit.ts';
import { publicQueryFor, type QueryInputField } from './modules.ts';
import { ApiBrasilAdapter, CpfCnpjAdapter, type QueryProvider } from './provider.ts';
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
      if (digits.length !== 11) throw new Error('NIS inválido. Informe os 11 dígitos.');
      return digits;
    case 'uf': {
      const normalized = raw.toLocaleUpperCase('pt-BR');
      if (!/^[A-Z]{2}$/.test(normalized)) throw new Error('Informe a sigla de UF com duas letras.');
      return normalized;
    }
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
): Promise<ProviderResult> {
  if (provider.name === 'cpfcnpj') {
    const primaryField = definition.inputFields[0];
    return provider.queryModule(definition, primaryField ? String(inputs[primaryField.key] ?? '') : '');
  }
  return provider.queryModule(definition, inputs);
}

export interface RunQueryInput {
  userId: string;
  entity: string;
  keyType: string;
  keyValue: string;
  mode?: QueryMode;
  moduleKey?: string;
  inputs?: Row;
  provider?: QueryProvider;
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
      status: 'completed',
      cost_cents: 0,
      charged_cents: 0,
      module_key: cached.module_key ?? null,
      error: null,
      created_at: now,
    });
    await store.upsert(
      'query_results',
      {
        query_id: query.id,
        raw_encrypted: cached.raw_encrypted,
        normalized_json: cached.normalized_json,
        fetched_at: now,
      },
      'query_id',
    );
    return query;
  }

  const price = await resolvePrice(store, entity, keyType, mode, input.moduleKey);
  assertSafeMargin(price);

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
    }
    throw error;
  }

  const refund = async (reason: string): Promise<Row> => {
    try {
      await creditWallet(store, {
        userId: input.userId,
        amountCents: price.priceCents,
        reference: `refund:${query.id}`,
        description: 'Estorno de consulta não concluída',
        metadata: { query_id: query.id, reason },
      }, 'refund');
    } catch {
      return (await store.selectById('queries', query.id)) ?? query;
    }
    return (await store.update('queries', query.id, {
      status: 'failed',
      error: reason,
      charged_cents: 0,
      provider: null,
    })) ?? query;
  };

  let result: ProviderResult;
  try {
    const provider = input.provider ?? (publicQuery.provider === 'apibrasil' ? new ApiBrasilAdapter() : new CpfCnpjAdapter());
    result = await callProvider(provider, publicQuery, canonicalInputs);
  } catch (error) {
    return refund(error instanceof Error ? error.message : 'Falha de comunicação com o provedor');
  }
  if (!result.ok) {
    return refund(result.error || 'Erro no provedor');
  }

  const normalized = { ...result.normalized, module_label: price.moduleLabel };
  const rawEncrypted = await encryptText(JSON.stringify(result.raw));
  await store.upsert(
    'query_results',
    { query_id: query.id, raw_encrypted: rawEncrypted, normalized_json: normalized, fetched_at: now },
    'query_id',
  );
  await store.update('queries', query.id, {
    status: 'completed',
    provider: result.provider,
    cost_cents: result.cost_cents || price.costCents,
    charged_cents: price.priceCents,
    module_key: price.moduleKey,
    error: null,
  });
  if (!result.raw?.mock) {
    const settings = await getRuntimeSettings(store);
    try {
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
  return (await store.selectById('queries', query.id)) ?? query;
}

export class PermissionError extends Error {}
