import { describe, expect, it } from 'vitest';
import { formatMoney, packagePaymentSummary } from '../supabase/functions/_shared/pricing.ts';

describe('resumo de pagamento de pacotes', () => {
  it('informa o valor pago, o crédito total e o bônus quando houver', () => {
    const summary = packagePaymentSummary(3000, 3500);

    expect(summary).toContain(`Pague ${formatMoney(3000)}`);
    expect(summary).toContain(`receba ${formatMoney(3500)}`);
    expect(summary).toContain(`bônus de ${formatMoney(500)}`);
  });

  it('não informa bônus quando o pacote não oferece crédito extra', () => {
    const summary = packagePaymentSummary(1500, 1500);

    expect(summary).toContain(`Pague ${formatMoney(1500)}`);
    expect(summary).toContain(`receba ${formatMoney(1500)}`);
    expect(summary).not.toContain('bônus');
  });
});
