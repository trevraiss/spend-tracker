// SPDX-License-Identifier: AGPL-3.0-only

import { accountTypeLabel, formatDate, formatMoney } from '@spend-tracker/domain';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Loading } from '../components/Loading';
import { accountsKey, useAccounts, useMe } from '../queries';
import { useServices } from '../services';

export function AccountsPage() {
  const { api } = useServices();
  const queryClient = useQueryClient();
  const accounts = useAccounts();
  const isAdmin = useMe().data?.role === 'admin';
  const [showArchived, setShowArchived] = useState(false);

  const setArchived = useMutation({
    mutationFn: async ({ id, archived }: { id: number; archived: boolean }) => {
      const params = { path: { id } };
      const { data } = archived
        ? await api.POST('/api/admin/accounts/{id}/archive', { params })
        : await api.POST('/api/admin/accounts/{id}/restore', { params });
      if (!data) throw new Error('Could not change the account');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: accountsKey }),
  });

  const all = accounts.data ?? [];
  const archivedCount = all.filter((a) => a.archived).length;
  const visible = showArchived ? all : all.filter((a) => !a.archived);

  return (
    <section className="card">
      <header className="row">
        <h1>Accounts</h1>
        {isAdmin && (
          <Link className="button primary" to="/accounts/new">
            Add account
          </Link>
        )}
      </header>
      {accounts.isPending && <Loading />}
      {accounts.isError && <p role="alert" className="error">We couldn't load the accounts.</p>}
      {setArchived.isError && <p role="alert" className="error">We couldn't change the account. Please try again.</p>}
      {accounts.isSuccess && archivedCount > 0 && (
        <label className="check">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          Show archived ({archivedCount})
        </label>
      )}
      {accounts.isSuccess && visible.length === 0 && <p>{all.length === 0 ? 'No accounts yet.' : 'Every account is archived.'}</p>}
      {visible.length > 0 && (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Type</th>
                <th scope="col">Currency</th>
                <th scope="col" className="number">Opening balance</th>
                {isAdmin && <th scope="col">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {visible.map((account) => (
                <tr key={account.id}>
                  <th scope="row">
                    <Link to={`/transactions?account=${String(account.id)}`}>{account.name}</Link>
                    {account.archived && <span className="tag">Archived</span>}
                    {account.institution && <div className="muted">{account.institution}</div>}
                  </th>
                  <td>{accountTypeLabel(account.type)}</td>
                  <td>{account.currency}</td>
                  <td className="number">
                    {account.openingBalance !== null && formatMoney(account.openingBalance, account.currency)}
                    {account.openingBalanceDate !== null && <div className="muted">{formatDate(account.openingBalanceDate)}</div>}
                  </td>
                  {isAdmin && (
                    <td>
                      <div className="actions">
                        <Link className="button" to={`/accounts/${String(account.id)}/edit`} aria-label={`Edit ${account.name}`}>
                          Edit
                        </Link>
                        <button
                          type="button"
                          disabled={setArchived.isPending}
                          aria-label={`${account.archived ? 'Restore' : 'Archive'} ${account.name}`}
                          onClick={() => setArchived.mutate({ id: account.id, archived: !account.archived })}
                        >
                          {account.archived ? 'Restore' : 'Archive'}
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
