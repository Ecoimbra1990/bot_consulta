import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CrudDialog, type CrudField } from '../components/CrudDialog';
import { RowActions } from '../components/RowActions';
import { Table, type TableColumn } from '../components/Table';
import { getErrorMessage, invokeAdmin } from '../lib/api';
import { formBool, formNumber, formText, toFormBool, toFormText, type CrudValue, type CrudValues } from '../lib/crud';
import { formatCurrency, formatDateTime } from '../lib/format';
import { formatWalletTransactionKind } from '../lib/admin-labels';
import { supabase } from '../lib/supabase';
import type { ApiModule, User, WalletTransaction } from '../types';

type ModuleForm = CrudValues & { id: string; isNew?: boolean };
type AvailableModule = {
  moduleKey: string;
  label: string;
  provider: 'cpfcnpj' | 'apibrasil';
  group: string;
  menuOrder: number;
  defaultCostCents: number;
  defaultMarginPercent: number;
};

const publicModuleLabels: Record<string, string> = {
  'cpf-lookalike': 'CPF - Consulta básica',
  'cpf-f': 'CPF - Endereço completo',
  'cpf-h': 'CPF - Relacionamentos',
  'cpf-programas-sociais': 'CPF - Programas sociais',
  'cpf-cns': 'CPF - Cartão Nacional de Saúde (CNS)',
  'cpf-cnh': 'CPF - Carteira de Habilitação (CNH)',
  'cnpj-c': 'CNPJ - Consulta cadastral',
  'bin-nacional-completa': 'Veículo - Dados completos pela placa',
  'leilao-plus': 'Veículo - Histórico de leilão',
  'protestos-cartorio-nacional': 'CPF/CNPJ - Protestos em cartório',
  'credito-completo-pf-cadastro-positivo': 'CPF - Crédito e Cadastro Positivo',
  'dados-busca-telefone': 'Telefone - Busca cadastral',
  'multas-renainf': 'Veículo - Multas RENAINF',
  'restricoes-veiculares': 'Veículo - Restrições veiculares',
  'documento-crlv-ba': 'Veículo - CRLV da Bahia em PDF',
  'cadin-estadual': 'CADIN Estadual de Inadimplentes',
  'trf-certidao': 'Certidão da Justiça Federal (TRF)',
  'trt-consulta': 'Certidão de Ações Trabalhistas (TRT)',
  'pf-antecedentes': 'Certidão de Antecedentes da Polícia Federal',
  'tse-crimes-eleitorais': 'Certidão de Crimes Eleitorais',
  'tse-quitacao-eleitoral': 'Certidão de Quitação Eleitoral',
  'tj-certidao': 'Certidão dos Tribunais de Justiça',
  'certidao-negativa-de-debitos': 'Certidão Estadual PF',
  'certidao-negativa-de-debitos-pj': 'Certidão Estadual PJ',
  'certidao-negativa-cnj': 'Certidão Negativa CNJ PF',
  'stm-certidao': 'Certidão Negativa da Justiça Militar da União',
  'cnd-municipal': 'Certidão Negativa de Débitos Municipais',
  'mpf-certidao': 'Certidão Negativa do Ministério Público Federal',
  'ccd-pf': 'Certidão Conjunta de Débitos Federais (PF)',
  'ccd-pj': 'Certidão Conjunta de Débitos PJ',
  'bolsa-familia-nis': 'Parcelas do Bolsa Família por NIS',
  bpc: 'Parcelas do BPC - Benefício Assistencial',
};

const publicModuleKeys = new Set(Object.keys(publicModuleLabels));

function isPublicModuleKey(moduleKey: string | undefined): boolean {
  return Boolean(moduleKey && publicModuleKeys.has(moduleKey));
}

function moduleFields(isNew: boolean, available: AvailableModule[], categories: string[]): CrudField[] {
  return [
    ...(isNew ? [{
      name: 'module_key',
      label: 'Módulo disponível',
      type: 'select' as const,
      required: true,
      options: available.map((module) => ({
        value: module.moduleKey,
        label: `${module.label} · ${module.provider === 'apibrasil' ? 'APIBrasil' : 'CPF.CNPJ'}`,
      })),
    }] : []),
    { name: 'label', label: 'Nome apresentado no menu', required: true },
    {
      name: 'category',
      label: 'Grupo do menu',
      type: 'select',
      required: true,
      options: categories.map((category) => ({ value: category, label: category })),
    },
    { name: 'menu_order', label: 'Ordem no menu', type: 'number', min: 0, step: 1, required: true },
    {
      name: 'cost_cents',
      label: 'Custo da API (centavos)',
      type: 'number',
      min: 0,
      step: 1,
      required: true,
      description: 'Informe em centavos: R$ 1,00 = 100 centavos.',
    },
    {
      name: 'margin_percent',
      label: 'Margem bruta sobre a cobrança (%)',
      type: 'number',
      min: 0.01,
      max: 99.99,
      step: 0.01,
      required: true,
    },
    { name: 'active', label: 'Disponível no Telegram', type: 'checkbox' },
  ];
}

function calculatedPrice(module: ApiModule): { priceCents: number; profitCents: number } | null {
  const costCents = Number(module.cost_cents);
  const marginPercent = Number(module.margin_percent);
  if (!Number.isFinite(costCents) || costCents <= 0 || !Number.isFinite(marginPercent) || marginPercent <= 0 || marginPercent >= 100) {
    return null;
  }
  const marginBasisPoints = Math.round(marginPercent * 100);
  const priceCents = Math.max(costCents + 1, Math.round((costCents * 10_000) / (10_000 - marginBasisPoints)));
  return { priceCents, profitCents: priceCents - costCents };
}

type UserSummary = Pick<User, 'id' | 'name' | 'email'>;

export function CatalogPage() {
  const [modules, setModules] = useState<ApiModule[]>([]);
  const [availableModules, setAvailableModules] = useState<AvailableModule[]>([]);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<ModuleForm | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [modulesResult, transactionsResult, usersResult, availableResult] = await Promise.all([
        supabase.from('api_modules').select('*').order('menu_order', { ascending: true }).limit(200),
        supabase.from('wallet_transactions').select('*').order('created_at', { ascending: false }).limit(100),
        supabase.from('users').select('id,name,email'),
        invokeAdmin<{ modules: AvailableModule[] }>('module.available', {}),
      ]);
      const failed = modulesResult.error ?? transactionsResult.error ?? usersResult.error;
      if (failed) {
        setError(getErrorMessage(failed));
      } else {
        setModules(((modulesResult.data ?? []) as ApiModule[]).filter((module) => isPublicModuleKey(module.module_key)));
        setAvailableModules(availableResult.modules);
        setTransactions((transactionsResult.data ?? []) as WalletTransaction[]);
        setUsers((usersResult.data ?? []) as UserSummary[]);
      }
    } catch (loadError) {
      setError(getErrorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function startCreate() {
    setError(null);
    setNotice(null);
    const first = availableModules[0];
    setEditing({
      id: '',
      isNew: true,
      module_key: first?.moduleKey ?? '',
      label: first?.label ?? '',
      category: first?.group ?? '',
      menu_order: first ? String(first.menuOrder) : '100',
      cost_cents: first ? String(first.defaultCostCents) : '',
      margin_percent: first ? String(first.defaultMarginPercent) : '25',
      active: true,
    });
  }

  function startEdit(module: ApiModule) {
    setError(null);
    setNotice(null);
    setEditing({
      id: module.module_key,
      isNew: false,
      label: module.label ?? module.module_key,
      category: module.category ?? '',
      menu_order: String(module.menu_order),
      cost_cents: toFormText(module.cost_cents),
      margin_percent: toFormText(module.margin_percent),
      active: toFormBool(module.active),
    });
  }

  function setEditField(name: string, value: CrudValue) {
    setEditing((current) => {
      if (!current) return current;
      const next = { ...current, [name]: value };
      if (current.isNew && name === 'module_key') {
        const selected = availableModules.find((module) => module.moduleKey === String(value));
        if (selected) {
          next.label = selected.label;
          next.category = selected.group;
          next.menu_order = String(selected.menuOrder);
          next.cost_cents = String(selected.defaultCostCents);
          next.margin_percent = String(selected.defaultMarginPercent);
        }
      }
      return next;
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) {
      return;
    }
    const costCents = formNumber(editing, 'cost_cents');
    const marginPercent = formNumber(editing, 'margin_percent');
    if (costCents === null || costCents < 0) {
      setError('Informe o custo da API em centavos.');
      return;
    }
    const selectedModuleKey = formText(editing, 'module_key') || editing.id;
    const selectedModule = availableModules.find((module) => module.moduleKey === selectedModuleKey);
    const configuredModule = modules.find((module) => module.module_key === selectedModuleKey);
    if ((selectedModule?.provider === 'apibrasil' || configuredModule?.source === 'apibrasil') && costCents === 0) {
      setError('O custo da API deve ser maior que zero para módulos APIBrasil.');
      return;
    }
    if (marginPercent === null || marginPercent <= 0 || marginPercent >= 100) {
      setError('A margem bruta deve ser maior que 0% e menor que 100%.');
      return;
    }
    setSavingId(editing.id || formText(editing, 'module_key'));
    setError(null);
    setNotice(null);
    const payload = {
      module_key: formText(editing, 'module_key') || editing.id,
      label: formText(editing, 'label'),
      category: formText(editing, 'category'),
      menu_order: formNumber(editing, 'menu_order'),
      cost_cents: costCents,
      margin_percent: marginPercent,
      active: formBool(editing, 'active'),
    };
    try {
      await invokeAdmin(editing.isNew ? 'module.create' : 'module.update', payload);
      setEditing(null);
      setNotice(editing.isNew ? 'Módulo criado e disponível no Telegram.' : 'Módulo atualizado.');
      await load();
    } catch (submitError) {
      setError(getErrorMessage(submitError));
    } finally {
      setSavingId(null);
    }
  }

  async function handleDelete(module: ApiModule) {
    setError(null);
    setNotice(null);
    setSavingId(module.module_key);
    try {
      await invokeAdmin('module.delete', { module_key: module.module_key });
      setNotice(`Módulo ${module.label ?? module.module_key} removido.`);
      await load();
    } catch (deleteError) {
      setError(getErrorMessage(deleteError));
    } finally {
      setSavingId(null);
    }
  }

  async function handleSync() {
    setError(null);
    setNotice(null);
    setSyncing(true);
    try {
      const result = await invokeAdmin<{ modules: number; alerts: string[] }>('catalog.sync', {});
      setNotice(`Saldos CPF.CNPJ atualizados: ${result.modules} pacotes.${result.alerts.length ? ` ${result.alerts.join(' ')}` : ''}`);
      await load();
    } catch (syncError) {
      setError(getErrorMessage(syncError));
    } finally {
      setSyncing(false);
    }
  }

  const userNameById = new Map(users.map((user) => [user.id, user.name || user.email] as const));
  const categories = [...new Set([
    ...availableModules.map((module) => module.group),
    ...modules.map((module) => module.category).filter((category): category is string => Boolean(category)),
  ])];

  const moduleColumns: TableColumn<ApiModule>[] = [
    {
      header: 'Módulo',
      className: 'min-w-[220px]',
      render: (module) => (
        <div className="min-w-0">
          <div className="break-words font-medium text-white">
            {module.label || (isPublicModuleKey(module.module_key) ? publicModuleLabels[module.module_key!] : module.module_key)}
          </div>
          <div className="text-[10px] text-slate-400">
            {module.source === 'apibrasil' ? 'APIBrasil' : 'CPF.CNPJ'} · {module.service_name ?? module.module_key}
          </div>
        </div>
      ),
    },
    { header: 'Grupo', className: 'min-w-[130px]', render: (module) => module.category ?? '-' },
    {
      header: 'Custo API',
      className: 'min-w-[100px] whitespace-nowrap',
      render: (module) => formatCurrency(module.cost_cents),
    },
    {
      header: 'Margem bruta',
      className: 'min-w-[110px] whitespace-nowrap',
      render: (module) => {
        const margin = Number(module.margin_percent);
        return Number.isFinite(margin)
          ? `${margin.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`
          : '-';
      },
    },
    {
      header: 'Sugestão cobrança',
      className: 'min-w-[145px] whitespace-nowrap',
      render: (module) => {
        const price = calculatedPrice(module);
        return price ? formatCurrency(price.priceCents) : '-';
      },
    },
    {
      header: 'Lucro bruto',
      className: 'min-w-[115px] whitespace-nowrap',
      render: (module) => {
        const price = calculatedPrice(module);
        return price ? `+${formatCurrency(price.profitCents)}` : '-';
      },
    },
    {
      header: 'Saldo no provedor',
      className: 'min-w-[120px] whitespace-nowrap',
      render: (module) => module.provider_balance ?? '-',
    },
    {
      header: 'Telegram',
      className: 'min-w-[95px]',
      render: (module) => {
        if (!isPublicModuleKey(module.module_key)) {
          return 'Indisponível';
        }
        return module.active ? 'Ativo' : 'Inativo';
      },
    },
    {
      header: 'Atualizado',
      className: 'min-w-[140px] whitespace-nowrap',
      render: (module) => formatDateTime(module.updated_at),
    },
    {
      header: 'Ações',
      className: 'min-w-[110px]',
      render: (module) => (
        <RowActions
          disabled={savingId === module.module_key}
          onEdit={() => startEdit(module)}
          onDelete={() => void handleDelete(module)}
        />
      ),
    },
  ];

  const transactionColumns: TableColumn<WalletTransaction>[] = [
    { header: 'Usuário', render: (item) => userNameById.get(item.user_id) ?? item.user_id.slice(0, 8) },
    { header: 'Tipo', render: (item) => formatWalletTransactionKind(item.kind) },
    { header: 'Valor', render: (item) => formatCurrency(item.amount_cents) },
    { header: 'Descrição', render: (item) => item.description ?? '-' },
    { header: 'Data', render: (item) => <span className="whitespace-nowrap">{formatDateTime(item.created_at)}</span> },
  ];

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Catálogo e carteira</h1>
          <p className="mt-1 text-sm text-slate-400">
            Módulos CPF.CNPJ e APIBrasil, grupos do Telegram, custos, margens individuais e movimentações. O preço sugerido aplica a margem bruta configurada e arredonda para centavos.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSync()}
            className="rounded-md border border-slate-700 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-60"
          >
            {syncing ? 'Atualizando...' : 'Atualizar saldos CPF.CNPJ'}
          </button>
        </div>
      </div>

      {error && <p className="rounded-md bg-red-500/10 px-4 py-3 text-sm text-red-300">{error}</p>}
      {notice && <p className="rounded-md bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">{notice}</p>}

      {loading ? (
        <p className="text-sm text-slate-400">Carregando...</p>
      ) : (
        <>
          <section className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-white">Módulos de consulta</h2>
                <p className="mt-1 text-sm text-slate-400">
                  Adicione módulos já integrados aos provedores configurados. Novos provedores precisam ser integrados primeiro.
                </p>
              </div>
              <button
                type="button"
                disabled={availableModules.length === 0}
                onClick={startCreate}
                title={availableModules.length === 0 ? 'Todos os módulos integrados já estão cadastrados.' : undefined}
                className="shrink-0 rounded-md bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Adicionar módulo
              </button>
            </div>
            {availableModules.length === 0 && (
              <p className="text-xs text-slate-500">Todos os módulos integrados já estão cadastrados.</p>
            )}
            <Table columns={moduleColumns} rows={modules} rowKey={(module) => module.module_key} />
          </section>
          <section className="space-y-4">
            <div>
              <h2 className="text-lg font-semibold text-white">Movimentações da carteira</h2>
              <p className="mt-1 text-sm text-slate-400">Exibindo as 100 movimentações mais recentes.</p>
            </div>
            <Table columns={transactionColumns} rows={transactions} rowKey={(item) => item.id} empty="Nenhuma movimentação encontrada." />
          </section>
        </>
      )}

      {editing && (
        <CrudDialog
          title={editing.isNew ? 'Novo módulo de consulta' : `Editar ${editing.label || editing.id}`}
          fields={moduleFields(Boolean(editing.isNew), availableModules, categories)}
          values={editing}
          onChange={setEditField}
          onSubmit={(event) => void handleSubmit(event)}
          onClose={() => setEditing(null)}
          saving={savingId === (editing.id || formText(editing, 'module_key'))}
          error={error}
        />
      )}
    </div>
  );
}
