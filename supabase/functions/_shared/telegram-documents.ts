import type { Row } from './types.ts';

const pdfFieldNames = new Set(['pdf', 'url_pdf', 'link_pdf', 'documento_pdf', 'arquivo_pdf', 'relatorio_pdf']);

function isPdfField(key: string): boolean {
  return pdfFieldNames.has(key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase());
}

function trustedPdfUrl(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:'
      || url.hostname !== 'gateway.apibrasil.io'
      || url.port !== ''
      || url.pathname !== '/proxy/'
      || !url.searchParams.get('u')
    ) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

function findPdfUrl(value: unknown, depth = 0): string | null {
  if (depth > 8 || value === null || typeof value !== 'object') {
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const url = findPdfUrl(item, depth + 1);
      if (url) return url;
    }
    return null;
  }
  for (const [key, item] of Object.entries(value as Row)) {
    if (isPdfField(key)) {
      const url = trustedPdfUrl(item);
      if (url) return url;
    }
    const nestedUrl = findPdfUrl(item, depth + 1);
    if (nestedUrl) return nestedUrl;
  }
  return null;
}

export function getApiBrasilPdfUrl(result: Row): string | null {
  return result.provider === 'apibrasil' ? findPdfUrl(result.data) : null;
}

export function omitPdfLinks(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(omitPdfLinks);
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Row)
        .filter(([key]) => !isPdfField(key))
        .map(([key, item]) => [key, omitPdfLinks(item)]),
    );
  }
  return value;
}
