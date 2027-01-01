// SPDX-License-Identifier: AGPL-3.0-only

import type { ApiSchemas } from '@spend-tracker/api-client';
import { formatBaseAmount, formatDate, formatMoney } from '@spend-tracker/domain';
import { useSearchParams } from 'react-router';
import { Loading } from '../components/Loading';
import { useAccounts, useTransactions } from '../queries';

type Account = ApiSchemas['AccountResponse'];

export function TransactionsPage() {
  const accounts = useAccounts();
  // In the address, so a filtered list can be linked to and survives a reload.
  const [search, setSearch] = useSearchParams();
  const selected = accounts.data?.find((a) => String(a.id) === search.get('account'));

  return (
    <section className="card">
      <h1>Transactions</h1>
      {accounts.isPending && <Loading />}
      {accounts.isError && <p role="alert" className="error">We couldn't load the accounts.</p>}
      {accounts.isSuccess && (
        <>
          <div className="field filter">
            <label htmlFor="account">Account</label>
            <select id="account" value={selected?.id ?? ''} onChange={(e) => setSearch(e.target.value ? { account: e.target.value } : {})}>
              <option value="">All accounts</option>
              {accounts.data.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.archived ? `${a.name} (archived)` : a.name}
                </option>
              ))}
            </select>
          </div>
          <TransactionList accounts={accounts.data} selected={selected} />
        </>
      )}
    </section>
  );
}

function TransactionList({ accounts, selected }: { accounts: Account[]; selected: Account | undefined }) {
  const pages = useTransactions(selected?.id);
  const rows = pages.data?.pages.flatMap((p) => p.transactions.map((t) => ({ ...t, inBase: formatBaseAmount(t, p.baseCurrency) }))) ?? [];
  return (
    <>
      {rows.length > 0 && (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Description</th>
                <th scope="col" className="number">Amount</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id}>
                  <td className="nowrap">{formatDate(t.date)}</td>
                  <td>
                    {t.description}
                    {!selected && <div className="muted">{accounts.find((a) => a.id === t.accountId)?.name}</div>}
                  </td>
                  <td className="number nowrap">
                    {formatMoney(t.amount, t.currency)}
                    {t.inBase && <div className="muted">{t.inBase}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages.isPending && <Loading />}
      {pages.isError && <p role="alert" className="error">We couldn't load the transactions. Please try again.</p>}
      {pages.isSuccess && rows.length === 0 && <p>{selected ? 'This account has no transactions yet.' : 'No transactions yet.'}</p>}
      {(pages.hasNextPage || (pages.isError && rows.length === 0)) && (
        <button type="button" disabled={pages.isFetching} onClick={() => void (rows.length === 0 ? pages.refetch() : pages.fetchNextPage())}>
          {rows.length === 0 ? 'Try again' : 'Show more'}
        </button>
      )}
    </>
  );
}
