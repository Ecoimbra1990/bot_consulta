import type { CrudField } from '../components/CrudDialog';

export const queryFields: CrudField[] = [
  {
    name: 'entity',
    label: 'Entidade',
    type: 'select',
    options: [
      { value: 'PF', label: 'PF' },
      { value: 'EMPRESA', label: 'Empresa' },
      { value: 'VEICULO', label: 'Veículo' },
      { value: 'DOCUMENTO', label: 'CPF ou CNPJ' },
    ],
  },
  { name: 'key_type', label: 'Tipo de chave' },
  { name: 'key_masked', label: 'Chave mascarada' },
  {
    name: 'status',
    label: 'Status',
    type: 'select',
    options: [
      { value: 'pending', label: 'Pendente' },
      { value: 'completed', label: 'Concluída' },
      { value: 'failed', label: 'Falhou' },
    ],
  },
  { name: 'cost_cents', label: 'Custo (centavos)', type: 'number', description: 'R$ 1,00 = 100 centavos.' },
  { name: 'charged_cents', label: 'Cobrado (centavos)', type: 'number', description: 'R$ 1,00 = 100 centavos.' },
  { name: 'module_key', label: 'Módulo' },
  { name: 'error', label: 'Erro' },
];
