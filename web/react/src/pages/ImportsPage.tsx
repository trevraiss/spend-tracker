// SPDX-License-Identifier: AGPL-3.0-only

import { formatDateTime, importStatusLabel, importSummary } from '@spend-tracker/domain';
import { Link } from 'react-router';
import { AdminOnly } from '../components/AdminOnly';
import { Loading } from '../components/Loading';
import { useAccounts, useImports, useMe } from '../queries';

export function ImportsPage() {
  const isAdmin = useMe().data?.role === 'admin';
  return (
    <section className="card">
      <header className="row">
        <h1>Imports</h1>
        {isAdmin && (
          <Link className="button primary" to="/imports/new">
            Import a file
          </Link>
        )}
      </header>
      <AdminOnly>
        <ImportList />
      </AdminOnly>
    </section>
  );
}

function ImportList() {
  const imports = useImports();
  const accounts = useAccounts();
  if (imports.isPending || accounts.isPending) return <Loading />;
  if (imports.isError || accounts.isError) return <p role="alert" className="error">We couldn't load the imports.</p>;
  if (imports.data.length === 0) return <p>No imports yet.</p>;
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">File</th>
            <th scope="col">Account</th>
            <th scope="col">Started</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {imports.data.map((item) => (
            <tr key={item.id}>
              <th scope="row">
                <Link to={`/imports/${String(item.id)}`}>{item.fileName}</Link>
              </th>
              <td>{accounts.data.find((a) => a.id === item.accountId)?.name}</td>
              <td>{formatDateTime(item.createdAt)}</td>
              <td>
                {importStatusLabel(item.status)}
                {item.counts && (item.status === 'committed' || item.status === 'ready_for_review') && (
                  <div className="muted">{importSummary(item.counts, item.status).join(', ')}</div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
