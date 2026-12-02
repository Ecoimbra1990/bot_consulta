import { formatCurrency, formatDateTime } from '../lib/format';

export interface ProviderBalancesSnapshot {
  checkedAt: string;
  cpfcnpj: {
    balanceCents: number | null;
    packagesUpdated: number;
    packageCount: number;
    error: string | null;
  };
  apibrasil: {
    balanceCents: number | null;
    error: string | null;
  };
}

interface ProviderBalancePanelProps {
  balances: ProviderBalancesSnapshot | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}

export function ProviderBalancePanel({ balances, loading, error, onRefresh }: ProviderBalancePanelProps) {
  const cpfPartial = Boolean(
    balances
    && balances.cpfcnpj.balanceCents !== null
    && balances.cpfcnpj.packagesUpdated < balances.cpfcnpj.packageCount,
  );

  return (
    <section aria-labelledby="provider-balances-title" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="provider-balances-title" className="text-lg font-semibold text-white">Saldo dos provedores</h2>
          <p className="mt-1 text-sm text-slate-400">Disponibilidade atual para consultas e recargas.</p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={onRefresh}
          className="rounded-md border border-slate-700 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-800 disabled:cursor-wait disabled:opacity-60"
        >
          {loading ? 'Consultando...' : 'Atualizar saldos'}
        </button>
      </div>

      {error && <p role="alert" className="text-sm text-rose-300">Falha ao atualizar os saldos: {error}</p>}

      <div className="grid gap-3 md:grid-cols-2">
        <article className="min-w-0 border border-emerald-900/70 border-l-2 border-l-emerald-500 bg-slate-900/70 p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">CPF.CNPJ API</h3>
              <p className="mt-1 text-xs text-slate-400">Saldo monetário da conta</p>
            </div>
              {balances?.cpfcnpj.balanceCents !== null && balances && (
              <span className={`shrink-0 text-[11px] font-semibold uppercase ${cpfPartial ? 'text-amber-300' : 'text-emerald-300'}`}>
                {cpfPartial ? 'Parcial' : 'Atualizado'}
              </span>
            )}
          </div>
          <p className="mt-5 break-words text-3xl font-semibold tabular-nums text-white">
            {loading ? 'Consultando' : 'Indisponível'}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            O saldo monetário da conta não é retornado pela API integrada.
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Estimativa das consultas restantes:{' '}
            {balances?.cpfcnpj.balanceCents === null || !balances
              ? 'indisponível'
              : formatCurrency(balances.cpfcnpj.balanceCents)}
            {balances && ` · ${balances.cpfcnpj.packagesUpdated}/${balances.cpfcnpj.packageCount} pacotes atualizados`}
          </p>
          {balances?.cpfcnpj.error && <p className="mt-3 break-words text-xs text-amber-300">{balances.cpfcnpj.error}</p>}
        </article>

        <article className="min-w-0 border border-sky-900/70 border-l-2 border-l-sky-500 bg-slate-900/70 p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">APIBrasil</h3>
              <p className="mt-1 text-xs text-slate-400">Saldo monetário da conta</p>
            </div>
            {balances?.apibrasil.balanceCents !== null && balances && (
              <span className="shrink-0 text-[11px] font-semibold uppercase text-emerald-300">Atualizado</span>
            )}
          </div>
          <p className="mt-5 break-words text-3xl font-semibold tabular-nums text-white">
            {balances?.apibrasil.balanceCents === null || !balances
              ? loading ? 'Consultando' : 'Indisponível'
              : formatCurrency(balances.apibrasil.balanceCents)}
          </p>
          <p className="mt-1 text-xs text-slate-400">Valor retornado pela API da conta APIBrasil.</p>
          {balances?.apibrasil.error && <p className="mt-3 break-words text-xs text-rose-300">{balances.apibrasil.error}</p>}
        </article>
      </div>

      {balances && <p className="text-right text-xs text-slate-500">Última consulta: {formatDateTime(balances.checkedAt)}</p>}
    </section>
  );
}