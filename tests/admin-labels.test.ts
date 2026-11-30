import { describe, expect, it } from 'vitest';
import {
  formatPaymentStatus,
  formatQueryEntity,
  formatQueryStatus,
  formatWalletTransactionKind,
} from '../web/src/lib/admin-labels.ts';

describe('rótulos do painel administrativo', () => {
  it('apresenta estados e tipos internos em português', () => {
    expect(formatQueryStatus('completed')).toBe('Concluída');
    expect(formatPaymentStatus('pending')).toBe('Pendente');
    expect(formatWalletTransactionKind('refund')).toBe('Estorno');
    expect(formatQueryEntity('EMPRESA')).toBe('Pessoa jurídica');
  });

  it('mantém visíveis valores desconhecidos em vez de escondê-los', () => {
    expect(formatPaymentStatus('reversed')).toBe('reversed');
  });
});
