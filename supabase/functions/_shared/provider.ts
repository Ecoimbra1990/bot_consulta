import { config } from './env.ts';
import { ASYNC_QUERY_PACKAGE_IDS, type PublicQueryDefinition } from './modules.ts';
import type { ProviderResult, Row } from './types.ts';

export interface QueryProvider {
  readonly name: string;
  queryModule(definition: PublicQueryDefinition, document: string): Promise<ProviderResult>;
  packageBalance(packageId: number): Promise<number>;
}

function providerError(body: Row, status?: number): string {
  const message = String(body?.erro ?? body?.message ?? '').trim();
  const code = body?.erroCodigo ?? body?.code;
  const details = [message, code !== undefined ? `código ${code}` : ''].filter(Boolean).join(' — ');
  return details || `CPF.CNPJ API HTTP ${status ?? 'inválido'}`;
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

  async queryModule(definition: PublicQueryDefinition, document: string): Promise<ProviderResult> {
    if (!this.token) {
      return this.unavailable('CPF_CNPJ_API_TOKEN não configurado');
    }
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
      const data = raw.data ?? {};
      return {
        provider: this.name,
        ok: true,
        normalized: {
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
