import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CrudDialog, type CrudField } from '../components/CrudDialog';
import { RowActions } from '../components/RowActions';
import { Table, type TableColumn } from '../components/Table';
import { getErrorMessage, invokeAdmin } from '../lib/api';
import { formBool, formNumber, formText, toFormBool, toFormText, type CrudValue, type CrudValues } from '../lib/crud';
import { formatCurrency, formatDateTime } from '../lib/format';
import { supabase } from '../lib/supabase';
import type { ApiModule, User, WalletTransaction } from '../types';

type ModuleForm = CrudValues & { id: string; isNew?: boolean };

const publicModuleLabels: Record<string, string> = {
  'cpf-lookalike': 'CPF - Consulta básica',
  'cpf-h': 'CPF - Relacionamentos',
  'cpf-programas-sociais': 'CPF - Programas sociais',
  'cpf-cns': 'CPF - Cartão Nacional de Saúde (CNS)',
  'cpf-cnh': 'CPF - Carteira de Habilitação (CNH)',
  'cnpj-c': 'CNPJ - Consulta cadastral',
  'bin-nacional-completa': 'Veículo - Dados completos pela placa',
  'leilao-plus': 'Veículo - Histórico de leilão',
  'protestos-cartorio-nacional': 'CPF/CNPJ - Protestos em cartório',
  'credito-completo-pf-cadastro-positivo': 'CPF - Crédito e Cadastro Positivo',
};

const publicModuleKeys = new Set(Object.keys(publicModuleLabels));

function isPublicModuleKey(moduleKey: string | undefined): boolean {
  return Boolean(moduleKey && publicModuleKeys.has(moduleKey));
}

function moduleFields(isNew: boolean): CrudField[] {
  return [
    ...(isNew ? [{ name: 'module_key', label: 'Chave do módulo (ex.: cpf-score)' }] : []),
    { name: 'cost_cents', label: 'Custo da API (centavos)', type: 'number', min: 0, step: 1, required: true },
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
    const [modulesResult, transactionsResult, usersResult] = await Promise.all([
      supabase.from('api_modules').select('*').order('menu_order', { ascending: true }).limit(200),
      supabase.from('wallet_transactions').select('*').order('created_at', { ascending: false }).limit(100),
      supabase.from('users').select('id,name,email'),
    ]);
    const failed = modulesResult.error ?? transactionsResult.error ?? usersResult.error;
    if (failed) {
      setError(getErrorMessage(failed));
    } else {
      setModules(((modulesResult.data ?? []) as ApiModule[]).filter((module) => isPublicModuleKey(module.module_key)));
      setTransactions((transactionsResult.data ?? []) as WalletTransaction[]);
      setUsers((usersResult.data ?? []) as UserSummary[]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function startCreate() {
    setError(null);
    setNotice(null);
    setEditing({
      id: '',
      isNew: true,
      module_key: '',
      source: 'cpfcnpj',
      cost_cents: '',
      margin_percent: '50',
      active: true,
    });
  }

  function startEdit(module: ApiModule) {
    setError(null);
    setNotice(null);
    setEditing({
      id: module.module_key,
      isNew: false,
      cost_cents: toFormText(module.cost_cents),
      margin_percent: toFormText(module.margin_percent),
      active: toFormBool(module.active),
    });
  }

  function setEditField(name: string, value: CrudValue) {
    setEditing((current) => (current ? { ...current, [name]: value } : current));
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
    if (marginPercent === null || marginPercent <= 0 || marginPercent >= 100) {
      setError('A margem bruta deve ser maior que 0% e menor que 100%.');
      return;
    }
    setSavingId(editing.id || formText(editing, 'module_key'));
    setError(null);
    setNotice(null);
    const payload = {
      module_key: formText(editing, 'module_key') || editing.id,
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
      setNotice(`Saldos atualizados: ${result.modules} pacotes.${result.alerts.length ? ` ${result.alerts.join(' ')}` : ''}`);
      await load();
    } catch (syncError) {
      setError(getErrorMessage(syncError));
    } finally {
      setSyncing(false);
    }
  }

  const userNameById = new Map(users.map((user) => [user.id, user.name || user.email] as const));

  const moduleColumns: TableColumn<ApiModule>[] = [
    {
      header: 'Módulo',
      className: 'w-[23%]',
      render: (module) => (
        <div className="min-w-0">
          <div className="break-words font-medium text-white">
            {isPublicModuleKey(module.module_key) ? publicModuleLabels[module.module_key!] : module.label ?? module.module_key}
          </div>
          <div className="text-[10px] text-slate-400">Pacote #{module.service_name ?? module.module_key}</div>
        </div>
      ),
    },
    {
      header: 'Custo API',
      className: 'w-[10%] whitespace-nowrap',
      render: (module) => formatCurrency(module.cost_cents),
    },
    {
      header: 'Margem bruta',
      className: 'w-[10%] whitespace-nowrap',
      render: (module) => {
        const margin = Number(module.margin_percent);
        return Number.isFinite(margin)
          ? `${margin.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`
          : '-';
      },
    },
    {
      header: 'Sugestão cobrança',
      className: 'w-[13%] whitespace-nowrap',
      render: (module) => {
        const price = calculatedPrice(module);
        return price ? formatCurrency(price.priceCents) : '-';
      },
    },
    {
      header: 'Lucro bruto',
      className: 'w-[13%] whitespace-nowrap',
      render: (module) => {
        const price = calculatedPrice(module);
        return price ? `+${formatCurrency(price.profitCents)}` : '-';
      },
    },
    {
      header: 'Saldo do pacote',
      className: 'w-[9%] whitespace-nowrap',
      render: (module) => module.provider_balance ?? '-',
    },
    {
      header: 'Telegram',
      className: 'w-[8%]',
      render: (module) => {
        if (!isPublicModuleKey(module.module_key)) {
          return 'Indisponível';
        }
        return module.active ? 'Ativo' : 'Inativo';
      },
    },
    {
      header: 'Atualizado',
      className: 'w-[8%] break-words',
      render: (module) => formatDateTime(module.updated_at),
    },
    {
      header: 'Ações',
      className: 'w-[14%]',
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
    { header: 'Tipo', render: (item) => item.kind },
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
            Pacotes CPF.CNPJ API, custos, margens por módulo e movimentações de créditos. O preço sugerido usa lucro bruto ÷ cobrança e arredonda para centavos.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={startCreate}
            className="rounded-md bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-500"
          >
            Novo módulo
          </button>
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSync()}
            className="rounded-md border border-slate-700 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-60"
          >
            {syncing ? 'Atualizando...' : 'Atualizar saldos da API'}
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
            <h2 className="text-lg font-semibold text-white">Módulos de consulta</h2>
            <Table columns={moduleColumns} rows={modules} rowKey={(module) => module.module_key} fit />
          </section>
          <section className="space-y-4">
            <h2 className="text-lg font-semibold text-white">Movimentações da carteira</h2>
            <Table columns={transactionColumns} rows={transactions} rowKey={(item) => item.id} />
          </section>
        </>
      )}

      {editing && (
        <CrudDialog
          title={editing.isNew ? 'Novo módulo de consulta' : `Editar ${editing.label || editing.id}`}
          fields={moduleFields(Boolean(editing.isNew))}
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
