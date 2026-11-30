function label(value: string | null | undefined, labels: Record<string, string>): string {
  return value ? labels[value] ?? value : '-';
}

export function formatQueryStatus(value: string | null | undefined): string {
  return label(value, { pending: 'Pendente', completed: 'Concluída', failed: 'Falhou' });
}

export function formatPaymentStatus(value: string | null | undefined): string {
  return label(value, { pending: 'Pendente', paid: 'Pago', failed: 'Falhou', manual: 'Manual' });
}

export function formatPaymentKind(value: string | null | undefined): string {
  return label(value, { pix: 'PIX', subscription: 'Assinatura', manual: 'Manual' });
}

export function formatSubscriptionStatus(value: string | null | undefined): string {
  return label(value, {
    active: 'Ativa',
    past_due: 'Em atraso',
    canceled: 'Cancelada',
    expired: 'Expirada',
  });
}

export function formatSubscriptionSource(value: string | null | undefined): string {
  return label(value, { manual: 'Manual', mercadopago: 'Mercado Pago' });
}

export function formatPlanKind(value: string | null | undefined): string {
  return label(value, { package: 'Pacote de créditos', legacy: 'Plano legado' });
}

export function formatWalletTransactionKind(value: string | null | undefined): string {
  return label(value, { credit: 'Crédito', debit: 'Débito', refund: 'Estorno', bonus: 'Bônus', manual: 'Ajuste manual' });
}

export function formatQueryEntity(value: string | null | undefined): string {
  return label(value, {
    PF: 'Pessoa física',
    EMPRESA: 'Pessoa jurídica',
    VEICULO: 'Veículo',
    VEICULO_FROTA: 'Frota de veículos',
    DOCUMENTO: 'CPF/CNPJ',
    TELEFONE: 'Telefone',
    NIS: 'NIS',
  });
}

export function formatQueryKeyType(value: string | null | undefined): string {
  return label(value, {
    cpf: 'CPF',
    cnpj: 'CNPJ',
    cpf_cnpj: 'CPF/CNPJ',
    placa: 'Placa',
    renavam: 'RENAVAM',
    telefone: 'Telefone',
    nis: 'NIS',
  });
}

export function formatProviderName(value: string | null | undefined): string {
  return label(value, { cpfcnpj: 'CPF.CNPJ', apibrasil: 'APIBrasil', mercadopago: 'Mercado Pago' });
}
