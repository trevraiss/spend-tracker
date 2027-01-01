// SPDX-License-Identifier: AGPL-3.0-only

import {
  accountErrorsFromApi,
  accountTypes,
  currencyOptions,
  emptyAccountForm,
  readAccountForm,
  toAccountForm,
  type AccountFormErrors,
  type AccountFormValues,
} from '@spend-tracker/domain';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode, type SubmitEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Loading } from '../components/Loading';
import { accountsKey, useAccounts, useMe } from '../queries';
import { useServices } from '../services';

const currencies = currencyOptions();

/** Adds an account at /accounts/new, or edits one at /accounts/:id/edit. */
export function AccountFormPage() {
  const { id } = useParams();
  const me = useMe();
  const accounts = useAccounts();
  const account = accounts.data?.find((a) => String(a.id) === id);

  let content: ReactNode;
  if (me.isPending || accounts.isPending) content = <Loading />;
  else if (me.isError || accounts.isError) content = <p role="alert" className="error">We couldn't load this page.</p>;
  else if (me.data.role !== 'admin') content = <p>Only an admin can change accounts.</p>;
  else if (id === undefined) content = <AccountForm initial={emptyAccountForm} />;
  else if (!account) content = <p>This account doesn't exist.</p>;
  else content = <AccountForm key={account.id} id={account.id} initial={toAccountForm(account)} />;

  return (
    <section className="card form">
      <h1>{id === undefined ? 'Add account' : 'Edit account'}</h1>
      {content}
    </section>
  );
}

function AccountForm({ id, initial }: { id?: number; initial: AccountFormValues }) {
  const { api } = useServices();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<AccountFormErrors>({});
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    setFailed(false);
    const form = readAccountForm(values);
    setErrors(form.ok ? {} : form.errors);
    if (!form.ok) return;

    setSaving(true);
    try {
      const { data, error } =
        id === undefined
          ? await api.POST('/api/admin/accounts', { body: form.details })
          : await api.PUT('/api/admin/accounts/{id}', { params: { path: { id } }, body: form.details });
      if (data) {
        await queryClient.invalidateQueries({ queryKey: accountsKey });
        await navigate('/accounts');
        return;
      }
      const fieldErrors = accountErrorsFromApi(error);
      setErrors(fieldErrors ?? {});
      setFailed(!fieldErrors);
    } catch {
      setFailed(true);
    }
    setSaving(false);
  };

  /** The attributes every control shares. */
  const control = (field: keyof AccountFormValues) => ({
    id: field,
    name: field,
    value: values[field],
    onChange: (e: { target: { value: string } }) => setValues({ ...values, [field]: e.target.value }),
    'aria-invalid': errors[field] !== undefined,
    'aria-describedby': `${field}-error`,
  });
  const errorFor = (field: keyof AccountFormValues) => (
    <span id={`${field}-error`} className="error">
      {errors[field]}
    </span>
  );

  return (
    <form noValidate onSubmit={(e) => void save(e)}>
      <div className="field">
        <label htmlFor="name">Name</label>
        <input {...control('name')} autoComplete="off" />
        {errorFor('name')}
      </div>
      <div className="field">
        <label htmlFor="institution">Bank or institution (optional)</label>
        <input {...control('institution')} autoComplete="off" />
        {errorFor('institution')}
      </div>
      <div className="field">
        <label htmlFor="type">Type</label>
        <select {...control('type')}>
          {accountTypes.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
        {errorFor('type')}
      </div>
      <div className="field">
        <label htmlFor="currency">Currency</label>
        <select {...control('currency')}>
          <option value="">Choose a currency</option>
          {currencies.map((c) => (
            <option key={c.code} value={c.code}>
              {c.label}
            </option>
          ))}
        </select>
        {errorFor('currency')}
      </div>
      <div className="field">
        <label htmlFor="openingBalance">Opening balance (optional)</label>
        <input {...control('openingBalance')} autoComplete="off" />
        <span className="muted">Use a minus sign for money owed, such as -200.</span>
        {errorFor('openingBalance')}
      </div>
      <div className="field">
        <label htmlFor="openingBalanceDate">Opening balance date</label>
        <input {...control('openingBalanceDate')} type="date" />
        {errorFor('openingBalanceDate')}
      </div>
      {Object.keys(errors).length > 0 && <p role="alert" className="error">Please fix the problems above.</p>}
      {failed && <p role="alert" className="error">We couldn't save the account. Please try again.</p>}
      <div className="actions">
        <button type="submit" className="primary" disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        <Link className="button" to="/accounts">
          Cancel
        </Link>
      </div>
    </form>
  );
}
