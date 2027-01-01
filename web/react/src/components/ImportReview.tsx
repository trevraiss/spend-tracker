// SPDX-License-Identifier: AGPL-3.0-only

import type { ApiSchemas } from '@spend-tracker/api-client';
import { count, formatDate, formatMoney } from '@spend-tracker/domain';
import { useState, type ReactNode } from 'react';
import { usePossibleDuplicates } from '../queries';
import { ImportFindings, ImportTransactions } from './ImportTransactions';
import { Loading } from './Loading';

interface ImportReviewProps {
  item: ApiSchemas['ImportResponse'];
  counts: ApiSchemas['ImportCounts'];
  currency: string;
  busy: boolean;
  onCommit: (skip: number[]) => void;
  /** The other buttons. */
  children: ReactNode;
}

/** Shows what will be imported, and asks about each possible duplicate. */
export function ImportReview({ item, counts, currency, busy, onCommit, children }: ImportReviewProps) {
  const duplicates = usePossibleDuplicates(item.id);
  const [skip, setSkip] = useState<ReadonlySet<number>>(new Set());
  const importing = counts.transactions - skip.size;
  const toggle = (id: number) => setSkip((now) => new Set(now.has(id) ? [...now].filter((s) => s !== id) : [...now, id]));

  return (
    <>
      <ImportFindings item={item} counts={counts} />
      {counts.possibleDuplicates > 0 && (
        <section aria-labelledby="duplicates-heading">
          <h2 id="duplicates-heading">Possible duplicates</h2>
          <p>These look like transactions the account already has. Tick any that you don't want to import.</p>
          {duplicates.isPending && <Loading />}
          {duplicates.isError && <p role="alert" className="error">We couldn't load the possible duplicates.</p>}
          {duplicates.data && (
            <>
              <div className="actions">
                <button type="button" onClick={() => setSkip(new Set(duplicates.data.map((d) => d.id)))}>
                  Leave out all
                </button>
                <button type="button" onClick={() => setSkip(new Set())}>
                  Import all
                </button>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Leave out</th>
                      <th scope="col">In this file</th>
                      <th scope="col">Already in the account</th>
                      <th scope="col" className="number">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {duplicates.data.map((d) => (
                      <tr key={d.id}>
                        <td>
                          <input
                            type="checkbox" checked={skip.has(d.id)} onChange={() => toggle(d.id)}
                            aria-label={`Leave out ${d.description}, ${formatDate(d.date)}`}
                          />
                        </td>
                        <td>
                          {d.description}
                          <div className="muted">{formatDate(d.date)}</div>
                        </td>
                        <td>
                          {d.possibleDuplicateOf?.description}
                          {d.possibleDuplicateOf && <div className="muted">{formatDate(d.possibleDuplicateOf.date)}</div>}
                        </td>
                        <td className="number">{formatMoney(d.amount, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}
      <div className="actions">
        <button
          type="button" className="primary" disabled={busy || (counts.possibleDuplicates > 0 && !duplicates.data)}
          onClick={() => onCommit([...skip])}
        >
          {importing === 0 ? 'Finish without importing anything' : `Import ${count(importing, 'transaction')}`}
        </button>
        {children}
      </div>
      <ImportTransactions id={item.id} total={counts.transactions} currency={currency} />
    </>
  );
}
