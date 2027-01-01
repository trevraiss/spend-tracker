// SPDX-License-Identifier: AGPL-3.0-only

import type { ApiSchemas } from '@spend-tracker/api-client';
import { count, formatDate, formatMoney, importSummary } from '@spend-tracker/domain';
import { useImportTransactions } from '../queries';
import { Loading } from './Loading';

/** What was found in the file, and the rows that couldn't be read. */
export function ImportFindings({ item, counts }: { item: ApiSchemas['ImportResponse']; counts: ApiSchemas['ImportCounts'] }) {
  return (
    <>
      <ul className="plain">
        {importSummary(counts, item.status).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {item.problems.length > 0 && (
        <details>
          <summary>Rows that couldn't be read</summary>
          <ul>
            {item.problems.map((p) => (
              <li key={p.line}>
                Line {p.line}: {p.reason}
              </li>
            ))}
          </ul>
          {counts.unreadable > item.problems.length && <p className="muted">Only the first {item.problems.length} are listed.</p>}
        </details>
      )}
    </>
  );
}

export function ImportTransactions({ id, total, currency }: { id: number; total: number; currency: string }) {
  const pages = useImportTransactions(id);
  if (total === 0) return null;
  const rows = pages.data?.pages.flat() ?? [];
  return (
    <section aria-labelledby="transactions-heading">
      <h2 id="transactions-heading">Transactions</h2>
      {pages.isPending && <Loading />}
      {pages.isError && <p role="alert" className="error">We couldn't load the transactions.</p>}
      {rows.length > 0 && (
        <>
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
                    <td>{t.description}</td>
                    <td className="number">{formatMoney(t.amount, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length < total && (
            <div className="row">
              <span className="muted">
                Showing {rows.length.toLocaleString('en-AU')} of {count(total, 'transaction')}
              </span>
              <button type="button" disabled={pages.isFetching} onClick={() => void pages.fetchNextPage()}>
                Show more
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
