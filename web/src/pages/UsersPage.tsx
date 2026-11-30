import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { CrudDialog, type CrudField } from '../components/CrudDialog';
import { RowActions } from '../components/RowActions';
import { Table, type TableColumn } from '../components/Table';
import { getErrorMessage, invokeAdmin } from '../lib/api';
import { formNumber, formText, toFormText, type CrudValue, type CrudValues } from '../lib/crud';
import { formatCurrency, formatDateTime, parseCurrencyCents } from '../lib/format';
import { supabase } from '../lib/supabase';
import type { TelegramLink, User } from '../types';

const PAGE_SIZE = 50;

const inputClass = 'w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500';
const labelClass = 'mb-2 block text-sm font-medium text-slate-200';

interface NewUserForm {
  name: string;
  telegram_id: string;
  email: string;
  password: string;
  role: User['role'];
  status: User['status'];
}

const initialForm: NewUserForm = {
  name: '',
  telegram_id: '',
  email: '',
  password: '',
  role: 'user',
  status: 'pending',
};

const userFields: CrudField[] = [
  { name: 'name', label: 'Nome' },
  { name: 'telegram_id', label: 'Telegram ID', type: 'number' },
  { name: 'email', label: 'E-mail' },
  {
    name: 'role',
    label: 'Perfil',
    type: 'select',
    options: [
      { value: 'user', label: 'Usuário' },
      { value: 'admin', label: 'Admin' },
    ],
  },
  {
    name: 'status',
    label: 'Status',
    type: 'select',
    options: [
      { value: 'pending', label: 'Pendente' },
      { value: 'active', label: 'Ativo' },
      { value: 'blocked', label: 'Bloqueado' },
    ],
  },
];

export function UsersPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [links, setLinks] = useState<TelegramLink[]>([]);
  const [searchInput, setSearchInput] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [count, setCount] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const loadSequence = useRef(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [form, setForm] = useState<NewUserForm>(initialForm);
  const [creating, setCreating] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [editing, setEditing] = useState<(CrudValues & { id: string }) | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const requestId = ++loadSequence.current;
    setLoading(true);
    setLoadError(null);
    setUsers([]);
    setLinks([]);
    setCount(0);

    if (!searchTerm.trim()) {
      setLoading(false);
      return;
    }

    try {
      const filterValue = searchTerm.trim().slice(0, 100).replace(/[\\,()"%*_]/g, ' ').trim();
      if (!filterValue) {
        setUsers([]);
        setLinks([]);
        setCount(0);
        setLoadError('Informe um Telegram ID, nome ou e-mail válido para pesquisar.');
        return;
      }

      const from = page * PAGE_SIZE;
      const clauses = [`name.ilike.*${filterValue}*`, `email.ilike.*${filterValue}*`];
      const telegramIdSearch = /^\d{1,20}$/.test(searchTerm.trim()) ? searchTerm.trim() : null;
      if (telegramIdSearch && BigInt(telegramIdSearch) <= 9_223_372_036_854_775_807n) {
        clauses.push(`telegram_id.eq.${telegramIdSearch}`);
      }

      if (telegramIdSearch) {
        const telegramLinkResult = await supabase
          .from('user_telegram_accounts')
          .select('user_id')
          .eq('telegram_id', telegramIdSearch)
          .limit(1);
        if (requestId !== loadSequence.current) {
          return;
        }
        if (telegramLinkResult.error) {
          setLoadError(getErrorMessage(telegramLinkResult.error));
          return;
        }
        const linkedUserId = telegramLinkResult.data?.[0]?.user_id;
        if (linkedUserId) {
          clauses.push(`id.eq.${linkedUserId}`);
        }
      }

      const usersResult = await supabase
        .from('users')
        .select('*', { count: 'exact' })
        .or(clauses.join(','))
        .order('created_at', { ascending: false })
        .range(from, from + PAGE_SIZE - 1);
      if (requestId !== loadSequence.current) {
        return;
      }

      if (usersResult.error) {
        setLoadError(getErrorMessage(usersResult.error));
        return;
      }

      const resultUsers = (usersResult.data ?? []) as User[];
      const userIds = resultUsers.map((user) => user.id);
      let resultLinks: TelegramLink[] = [];
      if (userIds.length > 0) {
        const linksResult = await supabase
          .from('user_telegram_accounts')
          .select('*')
          .in('user_id', userIds)
          .limit(500);
        if (requestId !== loadSequence.current) {
          return;
        }
        if (linksResult.error) {
          setLoadError(getErrorMessage(linksResult.error));
          return;
        }
        resultLinks = (linksResult.data ?? []) as TelegramLink[];
      }
      setUsers(resultUsers);
      setLinks(resultLinks);
      setCount(usersResult.count ?? 0);
    } catch (error) {
      if (requestId === loadSequence.current) {
        setLoadError(getErrorMessage(error));
      }
    } finally {
      if (requestId === loadSequence.current) {
        setLoading(false);
      }
    }
  }, [page, searchTerm]);

  useEffect(() => {
    void load();
  }, [load]);

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(0);
    setSearchTerm(searchInput.trim());
  }

  function clearSearch() {
    setSearchInput('');
    setSearchTerm('');
    setPage(0);
  }

  function setField<K extends keyof NewUserForm>(field: K, value: NewUserForm[K]) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreating(true);
    setActionError(null);

    try {
      const telegramId = form.telegram_id.trim();
      const email = form.email.trim();

      await invokeAdmin('user.create', {
        name: form.name.trim(),
        telegram_id: telegramId ? Number(telegramId) : null,
        email,
        password: form.password,
        role: form.role,
        status: form.status,
      });

      setForm(initialForm);
      setSearchInput(email);
      setSearchTerm(email);
      setPage(0);
    } catch (error) {
      setActionError(getErrorMessage(error));
    } finally {
      setCreating(false);
    }
  }

  async function handleStatus(user: User, status: User['status']) {
    if (status === user.status) {
      return;
    }

    setUpdatingId(user.id);
    setActionError(null);

    try {
      await invokeAdmin('user.updateStatus', {
        user_id: user.id,
        status,
      });

      setUsers((current) => current.map((item) => (item.id === user.id ? { ...item, status } : item)));
    } catch (error) {
      setActionError(getErrorMessage(error));
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleAdjust(user: User) {
    const raw = window.prompt('Valor em reais (ex.: 10,50; use negativo para debitar):');
    if (raw === null) {
      return;
    }
    const amountCents = parseCurrencyCents(raw);
    if (amountCents === null || amountCents === 0) {
      setActionError('Informe um valor válido em reais, por exemplo 10,50.');
      return;
    }
    setActionError(null);
    try {
      await invokeAdmin('wallet.adjust', {
        user_id: user.id,
        amount_cents: amountCents,
        description: 'Ajuste via painel administrativo',
      });
      await load();
    } catch (error) {
      setActionError(getErrorMessage(error));
    }
  }

  async function handleLink(user: User) {
    const telegramId = window.prompt('Telegram ID a vincular a esta carteira:');
    if (telegramId === null) {
      return;
    }
    setActionError(null);
    try {
      await invokeAdmin('telegram.link', { user_id: user.id, telegram_id: telegramId.trim() });
      await load();
    } catch (error) {
      setActionError(getErrorMessage(error));
    }
  }

  function startEdit(user: User) {
    setActionError(null);
    setEditing({
      id: user.id,
      name: toFormText(user.name),
      telegram_id: toFormText(user.telegram_id),
      email: toFormText(user.email),
      role: user.role,
      status: user.status,
    });
  }

  function setEditField(name: string, value: CrudValue) {
    setEditing((current) => (current ? { ...current, [name]: value } : current));
  }

  async function handleUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) {
      return;
    }
    setSavingId(editing.id);
    setActionError(null);

    try {
      await invokeAdmin('crud.update', {
        table: 'users',
        id: editing.id,
        patch: {
          name: formText(editing, 'name'),
          telegram_id: formNumber(editing, 'telegram_id'),
          email: formText(editing, 'email').toLowerCase(),
          role: formText(editing, 'role'),
          status: formText(editing, 'status'),
        },
      });
      setEditing(null);
      await load();
    } catch (error) {
      setActionError(getErrorMessage(error));
    } finally {
      setSavingId(null);
    }
  }

  const columns: TableColumn<User>[] = [
    {
      header: 'Usuário',
      render: (user) => (
        <div>
          <div className="font-medium text-white">{user.name}</div>
          <div className="text-xs text-slate-400">{user.email}</div>
        </div>
      ),
    },
    { header: 'Telegram', render: (user) => user.telegram_id ?? '-' },
    { header: 'Contas Telegram', render: (user) => links.filter((link) => link.user_id === user.id).length },
    { header: 'Saldo', render: (user) => formatCurrency(user.wallet_balance_cents ?? 0) },
    {
      header: 'Perfil',
      render: (user) => (
        <span className={`rounded-full px-2 py-1 text-xs ${user.role === 'admin' ? 'bg-sky-500/15 text-sky-300' : 'bg-slate-700 text-slate-300'}`}>
          {user.role === 'admin' ? 'Admin' : 'Usuário'}
        </span>
      ),
    },
    {
      header: 'Status',
      render: (user) => (
        <select
          aria-label={`Status de ${user.name}`}
          disabled={updatingId === user.id}
          value={user.status}
          onChange={(event) => void handleStatus(user, event.target.value as User['status'])}
          className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100 disabled:opacity-50"
        >
          <option value="pending">Pendente</option>
          <option value="active">Ativo</option>
          <option value="blocked">Bloqueado</option>
        </select>
      ),
    },
    {
      header: 'Criado em',
      render: (user) => <span className="whitespace-nowrap">{formatDateTime(user.created_at)}</span>,
    },
    {
      header: 'Ações',
      render: (user) => (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={savingId === user.id}
            onClick={() => void handleAdjust(user)}
            className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            Ajustar saldo
          </button>
          <button
            type="button"
            disabled={savingId === user.id}
            onClick={() => void handleLink(user)}
            className="rounded-md bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-600 disabled:opacity-50"
          >
            Vincular Telegram
          </button>
          <RowActions
            disabled={savingId === user.id}
            onEdit={() => startEdit(user)}
          />
        </div>
      ),
    },
  ];

  const totalPages = Math.max(1, Math.ceil(count / PAGE_SIZE));

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-white">Usuários</h1>
        <p className="mt-1 text-sm text-slate-400">
          Pesquise por Telegram ID, nome ou e-mail para consultar e administrar um cadastro. Ajustes de saldo geram lançamento financeiro; exclusões de dados são tratadas em Solicitações de privacidade. “Pendente” não bloqueia o bot; consultas exigem consentimento, conta desbloqueada e saldo suficiente.
        </p>
      </div>

      <form className="flex flex-col gap-3 rounded-lg border border-slate-800 bg-slate-900 p-5 sm:flex-row" onSubmit={handleSearch}>
        <div className="flex-1">
          <label className={labelClass} htmlFor="user-search">Buscar usuário</label>
          <input
            id="user-search"
            type="search"
            className={inputClass}
            placeholder="Telegram ID, nome ou e-mail"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            maxLength={100}
          />
        </div>
        <div className="flex items-end gap-2">
          <button
            type="submit"
            disabled={loading || !searchInput.trim()}
            className="rounded-md bg-sky-600 px-4 py-2 font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            Buscar
          </button>
          <button
            type="button"
            onClick={clearSearch}
            disabled={!searchInput && !searchTerm}
            className="rounded-md border border-slate-700 px-4 py-2 text-slate-200 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Limpar
          </button>
        </div>
      </form>

      <section className="rounded-lg border border-slate-800 bg-slate-900 p-5">
        <h2 className="text-lg font-semibold text-white">Novo usuário</h2>
        <form className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" onSubmit={handleCreate}>
          <div>
            <label className={labelClass} htmlFor="new-user-name">Nome</label>
            <input id="new-user-name" required className={inputClass} value={form.name} onChange={(event) => setField('name', event.target.value)} />
          </div>
          <div>
            <label className={labelClass} htmlFor="new-user-telegram">Telegram ID</label>
            <input id="new-user-telegram" type="number" className={inputClass} value={form.telegram_id} onChange={(event) => setField('telegram_id', event.target.value)} />
          </div>
          <div>
            <label className={labelClass} htmlFor="new-user-email">E-mail</label>
            <input id="new-user-email" type="email" required className={inputClass} value={form.email} onChange={(event) => setField('email', event.target.value)} />
          </div>
          <div>
            <label className={labelClass} htmlFor="new-user-password">Senha</label>
                <input id="new-user-password" type="password" required minLength={12} className={inputClass} value={form.password} onChange={(event) => setField('password', event.target.value)} />
          </div>
          <div>
            <label className={labelClass} htmlFor="new-user-role">Perfil</label>
            <select id="new-user-role" className={inputClass} value={form.role} onChange={(event) => setField('role', event.target.value as User['role'])}>
              <option value="user">Usuário</option>
              <option value="admin">Admin</option>
            </select>
          </div>
          <div>
            <label className={labelClass} htmlFor="new-user-status">Status</label>
            <select id="new-user-status" className={inputClass} value={form.status} onChange={(event) => setField('status', event.target.value as User['status'])}>
              <option value="pending">Pendente</option>
              <option value="active">Ativo</option>
              <option value="blocked">Bloqueado</option>
            </select>
          </div>
          <div className="flex items-end sm:col-span-2 lg:col-span-3">
            <button
              type="submit"
              disabled={creating}
              className="rounded-md bg-sky-600 px-4 py-2 font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {creating ? 'Criando...' : 'Criar usuário'}
            </button>
          </div>
        </form>
        {actionError && <p className="mt-4 rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-300">{actionError}</p>}
      </section>

      {loadError && <p className="rounded-md bg-red-500/10 px-4 py-3 text-sm text-red-300">{loadError}</p>}

      {!searchTerm ? (
        <p className="rounded-lg border border-slate-800 bg-slate-900 p-5 text-sm text-slate-400">
          Os cadastros ficam ocultos até você pesquisar por Telegram ID, nome ou e-mail.
        </p>
      ) : loading ? (
        <p className="text-sm text-slate-400">Carregando...</p>
      ) : (
        <>
          <Table columns={columns} rows={users} rowKey={(user) => user.id} empty="Nenhum usuário encontrado para essa busca." />
          <div className="flex items-center justify-between text-sm text-slate-400">
            <span>
              Página {page + 1} de {totalPages} · {count} usuários
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page === 0}
                onClick={() => setPage((current) => Math.max(0, current - 1))}
                className="rounded-md border border-slate-700 px-3 py-2 text-slate-200 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Anterior
              </button>
              <button
                type="button"
                disabled={(page + 1) * PAGE_SIZE >= count}
                onClick={() => setPage((current) => current + 1)}
                className="rounded-md border border-slate-700 px-3 py-2 text-slate-200 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Próxima
              </button>
            </div>
          </div>
        </>
      )}

      {editing && (
        <CrudDialog
          title={`Editar ${editing.name || editing.email}`}
          fields={userFields}
          values={editing}
          onChange={setEditField}
          onSubmit={(event) => void handleUpdate(event)}
          onClose={() => setEditing(null)}
          saving={savingId === editing.id}
          error={actionError}
        />
      )}
    </div>
  );
}
