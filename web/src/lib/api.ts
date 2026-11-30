import { supabase } from './supabase';

export interface AdminSuccess<T> {
  ok: true;
  data: T;
}

export interface AdminFailure {
  ok: false;
  error: string;
}

export type AdminEnvelope<T> = AdminSuccess<T> | AdminFailure;

async function edgeFunctionErrorMessage(error: unknown): Promise<string | null> {
  if (!error || typeof error !== 'object' || !('context' in error)) {
    return null;
  }
  const context = error.context;
  if (!(context instanceof Response)) {
    return null;
  }
  try {
    const body: unknown = await context.clone().json();
    if (body && typeof body === 'object') {
      const message = (body as { error?: unknown; message?: unknown }).error
        ?? (body as { message?: unknown }).message;
      return typeof message === 'string' && message.trim() ? message : null;
    }
  } catch {
    return null;
  }
  return null;
}

export async function invokeAdmin<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('admin-api', {
    body: { action, payload },
  });

  if (error) {
    const detail = await edgeFunctionErrorMessage(error);
    if (detail) {
      throw new Error(detail);
    }
    throw error;
  }

  const response = data as AdminEnvelope<T> | null;

  if (!response) {
    throw new Error('Resposta inválida da API administrativa.');
  }

  if (response.ok === false) {
    throw new Error(response.error || 'Erro na API administrativa.');
  }

  if (response.ok !== true) {
    throw new Error('Resposta inválida da API administrativa.');
  }

  return response.data;
}

export function getErrorMessage(error: unknown): string {
  if (typeof error === 'string' && error) {
    return error;
  }

  if (error instanceof Error && error.message) {
    return error.message;
  }

  if (error && typeof error === 'object') {
    const message = (error as { message?: unknown }).message;

    if (typeof message === 'string' && message) {
      return message;
    }
  }

  return 'Ocorreu um erro inesperado.';
}
