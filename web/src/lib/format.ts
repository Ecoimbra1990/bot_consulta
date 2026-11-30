export function formatCurrency(cents: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(cents / 100);
}

export function parseCurrencyCents(value: string): number | null {
  const normalized = value.trim();
  if (!/^-?\d+(?:\.\d{3})*(?:,\d{1,2})?$/.test(normalized)) {
    return null;
  }
  const cents = Math.round(Number(normalized.replace(/\./g, '').replace(',', '.')) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) {
    return '-';
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return '-';
  }

  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date);
}
