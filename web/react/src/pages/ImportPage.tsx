// SPDX-License-Identifier: AGPL-3.0-only

import type { ApiSchemas } from '@spend-tracker/api-client';
import { count, formatDateTime, importStatusLabel, problemMessages, type ImportFormat } from '@spend-tracker/domain';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { AdminOnly } from '../components/AdminOnly';
import { ImportFormatEditor } from '../components/ImportFormatEditor';
import { ImportReview } from '../components/ImportReview';
import { ImportFindings, ImportTransactions } from '../components/ImportTransactions';
import { Loading } from '../components/Loading';
import { importsKey, useAccounts, useImport } from '../queries';
import { useServices } from '../services';

/** Follows one import: waiting, choosing a format, reviewing, and afterwards undoing it. */
export function ImportPage() {
  const { id } = useParams();
  return (
    <section className="card">
      <AdminOnly>
        <LoadedImport key={id} id={Number(id)} />
      </AdminOnly>
    </section>
  );
}

function LoadedImport({ id }: { id: number }) {
  const item = useImport(id);
  const accounts = useAccounts();
  if (item.data === null) return <p>This import doesn't exist.</p>;
  if (item.data && accounts.data) {
    const account = accounts.data.find((a) => a.id === item.data?.accountId);
    if (account) return <ImportSteps item={item.data} account={account} />;
  }
  return item.isError || accounts.isError ? <p role="alert" className="error">We couldn't load this import.</p> : <Loading />;
}

function ImportSteps({ item, account }: { item: ApiSchemas['ImportResponse']; account: ApiSchemas['AccountResponse'] }) {
  const { api } = useServices();
  const queryClient = useQueryClient();
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [changingFormat, setChangingFormat] = useState(false);
  const [confirmingUndo, setConfirmingUndo] = useState(false);
  // So that a format that couldn't read the file can be corrected instead of chosen again.
  const [lastFormat, setLastFormat] = useState<ImportFormat | null>(null);
  const params = { path: { id: item.id } };

  /** Sends a change, then shows the import as it is now, whether or not the change was accepted. */
  const change = async (send: () => Promise<{ error?: unknown; response: Response }>) => {
    setBusy(true);
    setProblems([]);
    let accepted = false;
    try {
      const { error, response } = await send();
      accepted = response.ok;
      const reasons = problemMessages(error);
      if (!accepted) setProblems(reasons.length > 0 ? reasons : ["We couldn't change the import. Please try again."]);
    } catch {
      setProblems(["We couldn't change the import. Please try again."]);
    }
    await queryClient.invalidateQueries({ queryKey: importsKey });
    setBusy(false);
    return accepted;
  };
  const cancel = () => void change(() => api.POST('/api/admin/imports/{id}/cancel', { params }));
  const commit = (skip: number[]) => void change(() => api.POST('/api/admin/imports/{id}/commit', { params, body: { skip } }));
  const undo = () => void change(() => api.POST('/api/admin/imports/{id}/rollback', { params })).then(() => setConfirmingUndo(false));
  const chooseFormat = async (format: ImportFormat) => {
    setLastFormat(format);
    if (await change(() => api.PUT('/api/admin/imports/{id}/format', { params, body: format }))) setChangingFormat(false);
  };

  const cancelButton = (
    <button type="button" disabled={busy} onClick={cancel}>
      Cancel import
    </button>
  );
  const startAgain = (
    <div className="actions">
      <Link className="button" to="/imports/new">
        Import a file
      </Link>
    </div>
  );

  return (
    <>
      <header>
        <h1>
          {item.fileName}
          <span className="tag">{importStatusLabel(item.status)}</span>
        </h1>
        <p className="muted">
          {account.name} · {formatDateTime(item.createdAt)}
        </p>
      </header>
      {problems.map((problem) => (
        <p key={problem} role="alert" className="error">{problem}</p>
      ))}

      {item.status === 'awaiting_upload' && (
        <>
          <p role="status">Waiting for the file. If the upload didn't finish, cancel this import and try again.</p>
          <div className="actions">{cancelButton}</div>
        </>
      )}
      {item.status === 'reading' && (
        <>
          <p role="status">Reading the file. This usually takes a few seconds.</p>
          <div className="actions">{cancelButton}</div>
        </>
      )}
      {item.status === 'awaiting_format' && (
        <>
          {item.error && <p role="alert" className="error">{item.error}</p>}
          <p>
            {item.detected?.suggestion
              ? 'Check that we understood the file. You only need to do this once for each account.'
              : "We couldn't work out this file. Choose what each column holds."}
          </p>
          <ImportFormatEditor account={account} format={lastFormat} detected={item.detected} busy={busy} onChoose={(f) => void chooseFormat(f)}>
            {cancelButton}
          </ImportFormatEditor>
        </>
      )}
      {item.status === 'ready_for_review' && changingFormat && (
        <ImportFormatEditor account={account} format={item.format} detected={item.detected} busy={busy} onChoose={(f) => void chooseFormat(f)}>
          <button type="button" disabled={busy} onClick={() => setChangingFormat(false)}>
            Back to review
          </button>
        </ImportFormatEditor>
      )}
      {item.status === 'ready_for_review' && !changingFormat && item.counts && (
        <ImportReview item={item} counts={item.counts} currency={account.currency} busy={busy} onCommit={commit}>
          <button type="button" disabled={busy} onClick={() => setChangingFormat(true)}>
            Change how it was read
          </button>
          {cancelButton}
        </ImportReview>
      )}
      {item.status === 'committed' && item.counts && (
        <>
          <ImportFindings item={item} counts={item.counts} />
          {confirmingUndo ? (
            <div role="group" aria-label="Undo this import?">
              <p>This deletes {count(item.counts.transactions, 'transaction')} from {account.name}. To get them back, import the file again.</p>
              <div className="actions">
                <button type="button" className="danger" disabled={busy} onClick={undo}>
                  Delete them
                </button>
                <button type="button" disabled={busy} onClick={() => setConfirmingUndo(false)}>
                  Keep them
                </button>
              </div>
            </div>
          ) : (
            <div className="actions">
              <button type="button" onClick={() => setConfirmingUndo(true)}>
                Undo import
              </button>
            </div>
          )}
          <ImportTransactions id={item.id} total={item.counts.transactions} currency={account.currency} />
        </>
      )}
      {item.status === 'failed' && (
        <>
          <p className="error">{item.error}</p>
          {startAgain}
        </>
      )}
      {item.status === 'cancelled' && (
        <>
          <p>This import was cancelled. Nothing was imported.</p>
          {startAgain}
        </>
      )}
      {item.status === 'rolled_back' && (
        <>
          <p>This import was undone, and its transactions were deleted.</p>
          {startAgain}
        </>
      )}
    </>
  );
}
