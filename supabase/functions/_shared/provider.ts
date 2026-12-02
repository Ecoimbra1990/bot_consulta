import { config } from './env.ts';
import { ASYNC_QUERY_PACKAGE_IDS, type PublicQueryDefinition } from './modules.ts';
import type { ProviderResult, Row } from './types.ts';

export interface QueryProvider {
  readonly name: string;
  queryModule(definition: PublicQueryDefinition, inputs: Row | string, idempotencyKey?: string): Promise<ProviderResult>;
  packageBalance?(packageId: number): Promise<number>;
}

function providerError(body: Row, status?: number): string {
  const message = String(body?.erro ?? body?.message ?? '').trim();
  const code = body?.erroCodigo ?? body?.code;
  const details = [message, code !== undefined ? `código ${code}` : ''].filter(Boolean).join(' — ');
  return details || `CPF.CNPJ API HTTP ${status ?? 'inválido'}`;
}

const CPF_CNPJ_RESPONSE_FIELDS = new Set([
  'status',
  'pacoteUsado',
  'saldo',
  'consultaID',
  'delay',
  'erro',
  'erroCodigo',
]);
const CPF_CNPJ_ASYNC_RESPONSE_FIELDS = new Set(['estado', 'documento', 'situacao']);
export const CPF_CNPJ_RESPONSE_FORMAT_VERSION = 2;

function hasResponseData(value: unknown): boolean {
  if (value === null || value === undefined || value === '') {
    return false;
  }
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  if (typeof value === 'object') {
    return Object.keys(value).length > 0;
  }
  return true;
}

export function cpfCnpjResponseData(raw: Row, packageId: number): unknown {
  if (hasResponseData(raw.data)) {
    return raw.data;
  }
  const responseFields = new Set(CPF_CNPJ_RESPONSE_FIELDS);
  if (ASYNC_QUERY_PACKAGE_IDS.has(packageId)) {
    for (const field of CPF_CNPJ_ASYNC_RESPONSE_FIELDS) {
      responseFields.add(field);
    }
  }
  return Object.fromEntries(
    Object.entries(raw).filter(([field]) => !responseFields.has(field)),
  );
}

export class CpfCnpjAdapter implements QueryProvider {
  readonly name = 'cpfcnpj';

  private get token(): string {
    return config.cpfCnpj.token;
  }

  private async get(path: string): Promise<Row> {
    if (!this.token) {
      throw new Error('CPF_CNPJ_API_TOKEN não configurado');
    }
    let response: Response;
    try {
      response = await fetch(`https://api.cpfcnpj.com.br/${encodeURIComponent(this.token)}/${path}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(60_000),
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new Error('Tempo limite excedido ao consultar CPF.CNPJ API');
      }
      throw new Error('Falha de comunicação com CPF.CNPJ API');
    }
    let body: Row;
    try {
      body = await response.json() as Row;
    } catch {
      throw new Error(`Resposta inválida da CPF.CNPJ API (HTTP ${response.status})`);
    }
    if (!response.ok || Number(body?.status) !== 1) {
      throw new Error(providerError(body, response.status));
    }
    return body;
  }

  async queryModule(definition: PublicQueryDefinition, inputs: Row | string): Promise<ProviderResult> {
    if (!this.token) {
      return this.unavailable('CPF_CNPJ_API_TOKEN não configurado');
    }
    if (definition.provider !== this.name || definition.packageId === undefined) {
      return this.unavailable('Módulo incompatível com o provedor CPF.CNPJ');
    }
    const inputValues = typeof inputs === 'string'
      ? { [definition.inputFields[0]?.key ?? definition.keyType]: inputs }
      : inputs;
    const document = String(inputValues[definition.inputFields[0]?.key ?? definition.keyType] ?? '');
    const urlPath = `${definition.packageId}/${encodeURIComponent(document)}`;
    try {
      let raw = await this.get(urlPath);
      if (ASYNC_QUERY_PACKAGE_IDS.has(definition.packageId)) {
        for (let attempt = 0; raw.estado === 'processando' && attempt < 1; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 60_000));
          raw = await this.get(urlPath);
        }
        if (raw.estado === 'processando') {
          return this.unavailable('Consulta ainda em processamento. Tente novamente em alguns minutos.');
        }
        if (raw.estado === 'erro') {
          return this.unavailable(providerError(raw));
        }
      }
      const data = cpfCnpjResponseData(raw, definition.packageId);
      return {
        provider: this.name,
        ok: true,
        normalized: {
          provider: this.name,
          response_format_version: CPF_CNPJ_RESPONSE_FORMAT_VERSION,
          entity: definition.entity,
          module_key: definition.moduleKey,
          module_label: definition.label,
          package_id: definition.packageId,
          document,
          data,
        },
        raw,
        error: '',
        cost_cents: 0,
      };
    } catch (error) {
      return this.unavailable(error instanceof Error ? error.message : String(error));
    }
  }

  async packageBalance(packageId: number): Promise<number> {
    const result = await this.get(`saldo/${packageId}`);
    const balance = Number(result?.pacote?.saldo);
    if (!Number.isFinite(balance)) {
      throw new Error(`Saldo inválido retornado para o pacote ${packageId}`);
    }
    return balance;
  }

  private unavailable(message: string): ProviderResult {
    return { provider: this.name, ok: false, normalized: {}, raw: {}, error: message, cost_cents: 0 };
  }
}

function apibrasilError(body: Row, status: number): string {
  const message = String(body?.message ?? body?.error_message ?? '').trim();
  if (status === 402) {
    return 'Saldo insuficiente na APIBrasil. Recarregue o saldo do provedor.';
  }
  return message || `APIBrasil HTTP ${status}`;
}

export class ApiBrasilAdapter implements QueryProvider {
  readonly name = 'apibrasil';

  async accountBalanceCents(): Promise<number> {
    if (!config.apiBrasil.token) {
      throw new Error('APIBRASIL_TOKEN não configurado');
    }
    let response: Response;
    try {
      response = await fetch('https://gateway.apibrasil.io/api/v2/balance', {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${config.apiBrasil.token}`,
        },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new Error('Tempo limite excedido ao consultar saldo da APIBrasil');
      }
      throw new Error('Falha de comunicação ao consultar saldo da APIBrasil');
    }

    let body: Row;
    try {
      body = await response.json() as Row;
    } catch {
      throw new Error(`Resposta inválida ao consultar saldo da APIBrasil (HTTP ${response.status})`);
    }
    if (!response.ok || body?.error !== false) {
      throw new Error(String(body?.message ?? `APIBrasil HTTP ${response.status}`));
    }

    const rawBalance = body.balance;
    let balance: number;
    if (typeof rawBalance === 'number') {
      balance = rawBalance;
    } else {
      const text = String(rawBalance ?? '').trim().replace(/[^\d.,-]/g, '');
      const normalized = text.includes(',')
        ? text.replace(/\./g, '').replace(',', '.')
        : /^-?\d{1,3}(?:\.\d{3})+$/.test(text)
          ? text.replace(/\./g, '')
          : text;
      balance = normalized ? Number(normalized) : Number.NaN;
    }
    const balanceCents = Math.round(balance * 100);
    if (!Number.isFinite(balance) || balance < 0 || !Number.isSafeInteger(balanceCents)) {
      throw new Error('Saldo inválido retornado pela APIBrasil');
    }
    return balanceCents;
  }

  async queryModule(
    definition: PublicQueryDefinition,
    inputs: Row | string,
    idempotencyKey: string = crypto.randomUUID(),
  ): Promise<ProviderResult> {
    if (!config.apiBrasil.token) {
      return this.unavailable('APIBRASIL_TOKEN não configurado');
    }
    if (definition.provider !== this.name || !definition.apiType) {
      return this.unavailable('Módulo incompatível com o provedor APIBrasil');
    }

    const values = typeof inputs === 'string'
      ? { [definition.inputFields[0]?.key ?? definition.keyType]: inputs }
      : inputs;
    const requestBody: Row = { tipo: definition.apiType };
    for (const field of definition.inputFields) {
      const value = values[field.key];
      if (value === undefined || value === null || value === '') {
        continue;
      }
      if (field.type === 'cpf_cnpj') {
        requestBody[String(value).length > 11 ? 'cnpj' : 'cpf'] = value;
      } else if (field.type === 'trf_region') {
        requestBody[field.key] = Number(value);
      } else {
        requestBody[field.key] = value;
      }
    }

    let response: Response;
    try {
      response = await fetch(`https://gateway.apibrasil.io/api/v2${definition.endpoint}`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiBrasil.token}`,
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(60_000),
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        return this.unavailable('Tempo limite excedido ao consultar APIBrasil.');
      }
      return this.unavailable('Falha de comunicação com APIBrasil.');
    }

    let body: Row;
    try {
      body = await response.json() as Row;
    } catch {
      return this.unavailable(`Resposta inválida da APIBrasil (HTTP ${response.status}).`);
    }
    if (!body || typeof body !== 'object' || !response.ok || body.error !== false) {
      return this.unavailable(apibrasilError(body, response.status));
    }

    const responseData = body.data ?? body.response;
    const data = responseData && typeof responseData === 'object'
      ? ((responseData as Row).dados ?? responseData)
      : {};
    return {
      provider: this.name,
      ok: true,
      normalized: {
        provider: this.name,
        entity: definition.entity,
        module_key: definition.moduleKey,
        module_label: definition.label,
        data,
      },
      raw: body,
      error: '',
      cost_cents: 0,
    };
  }

  private unavailable(message: string): ProviderResult {
    return { provider: this.name, ok: false, normalized: {}, raw: {}, error: message, cost_cents: 0 };
  }
}
