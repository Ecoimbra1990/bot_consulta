import { describe, expect, it } from 'vitest';
import { getApiBrasilPdfUrl, omitPdfLinks } from '../supabase/functions/_shared/telegram-documents.ts';

describe('entrega de documentos do Telegram', () => {
  it('encontra PDF aninhado de APIBrasil e omite o link da resposta em texto', () => {
    const url = 'https://gateway.apibrasil.io/proxy/?u=host%2Fpdf%2F123';
    const result = { provider: 'apibrasil', data: { certidao: { situacao: 'nada consta', pdf: url } } };
    expect(getApiBrasilPdfUrl(result)).toBe(url);
    expect(omitPdfLinks(result.data)).toEqual({ certidao: { situacao: 'nada consta' } });
  });

  it('recusa links fora do proxy HTTPS oficial e outros provedores', () => {
    expect(getApiBrasilPdfUrl({
      provider: 'apibrasil',
      data: { pdf: 'http://gateway.apibrasil.io/proxy/?u=host' },
    })).toBeNull();
    expect(getApiBrasilPdfUrl({
      provider: 'apibrasil',
      data: { pdf: 'https://example.com/file.pdf' },
    })).toBeNull();
    expect(getApiBrasilPdfUrl({
      provider: 'cpfcnpj',
      data: { pdf: 'https://gateway.apibrasil.io/proxy/?u=host' },
    })).toBeNull();
  });
});
