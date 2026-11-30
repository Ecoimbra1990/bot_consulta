import { describe, expect, it } from 'vitest';
import { parseCurrencyCents } from '../web/src/lib/format.ts';

describe('parseCurrencyCents', () => {
  it('converte valores brasileiros em reais para centavos', () => {
    expect(parseCurrencyCents('10,50')).toBe(1050);
    expect(parseCurrencyCents('-1.234,56')).toBe(-123456);
    expect(parseCurrencyCents('1000')).toBe(100000);
  });

  it('rejeita formatos ambíguos, inválidos ou fora da faixa segura', () => {
    expect(parseCurrencyCents('10,555')).toBeNull();
    expect(parseCurrencyCents('R$ 10,00')).toBeNull();
    expect(parseCurrencyCents('999999999999999999999999')).toBeNull();
  });
});
