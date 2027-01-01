// SPDX-License-Identifier: AGPL-3.0-only

import { uploadFile } from '@spend-tracker/api-client';
import { importFileProblem, problemMessages } from '@spend-tracker/domain';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { AdminOnly } from '../components/AdminOnly';
import { Loading } from '../components/Loading';
import { importsKey, useAccounts } from '../queries';
import { useServices } from '../services';

export function NewImportPage() {
  return (
    <section className="card form">
      <h1>Import a file</h1>
      <AdminOnly>
        <NewImport />
      </AdminOnly>
    </section>
  );
}

function NewImport() {
  const { api } = useServices();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const accounts = useAccounts();
  const [accountId, setAccountId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<{ account?: string; file?: string }>({});
  const [problems, setProblems] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);

  const upload = async (event: SubmitEvent) => {
    event.preventDefault();
    setProblems([]);
    const fileProblem = importFileProblem(file);
    setErrors({ ...(accountId === '' ? { account: 'Choose an account.' } : {}), ...(fileProblem ? { file: fileProblem } : {}) });
    if (accountId === '' || !file || fileProblem) return;

    setUploading(true);
    try {
      const { data, error } = await api.POST('/api/admin/imports', { body: { accountId: Number(accountId), fileName: file.name } });
      if (data) {
        await uploadFile(data, file);
        await queryClient.invalidateQueries({ queryKey: importsKey });
        await navigate(`/imports/${String(data.id)}`);
        return;
      }
      const reasons = problemMessages(error);
      setProblems(reasons.length > 0 ? reasons : ["We couldn't start the import. Please try again."]);
    } catch {
      setProblems(["We couldn't upload the file. Please try again."]);
    }
    setUploading(false);
  };

  if (accounts.isPending) return <Loading />;
  if (accounts.isError) return <p role="alert" className="error">We couldn't load the accounts.</p>;
  const open = accounts.data.filter((a) => !a.archived);
  if (open.length === 0) {
    return (
      <p>
        Every import belongs to an account. <Link to="/accounts/new">Add an account</Link> first.
      </p>
    );
  }

  return (
    <form noValidate onSubmit={(e) => void upload(e)}>
      <div className="field">
        <label htmlFor="account">Account</label>
        <select
          id="account" value={accountId} aria-invalid={errors.account !== undefined} aria-describedby="account-error"
          onChange={(e) => setAccountId(e.target.value)}
        >
          <option value="">Choose an account</option>
          {open.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({a.currency})
            </option>
          ))}
        </select>
        <span id="account-error" className="error">{errors.account}</span>
      </div>
      <div className="field">
        <label htmlFor="file">CSV file from your bank</label>
        <input
          id="file" type="file" accept=".csv,.txt,text/csv" aria-invalid={errors.file !== undefined} aria-describedby="file-error"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
        <span className="muted">Up to 10 MB. You can check everything before it's imported.</span>
        <span id="file-error" className="error">{errors.file}</span>
      </div>
      {problems.map((problem) => (
        <p key={problem} role="alert" className="error">{problem}</p>
      ))}
      <div className="actions">
        <button type="submit" className="primary" disabled={uploading}>
          {uploading ? 'Uploading…' : 'Upload'}
        </button>
        <Link className="button" to="/imports">
          Cancel
        </Link>
      </div>
    </form>
  );
}
