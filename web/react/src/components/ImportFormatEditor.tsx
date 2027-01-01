// SPDX-License-Identifier: AGPL-3.0-only

import type { ApiSchemas } from '@spend-tracker/api-client';
import {
  importAmountModes,
  importColumnName,
  importColumnOptions,
  importDateFormats,
  importDecimalSeparators,
  importDelimiters,
  importEncodings,
  importQuotes,
  importThousandsSeparators,
  readImportFormatForm,
  toggleDescriptionColumn,
  toImportFormatForm,
  type DetectedFormat,
  type ImportAmountMode,
  type ImportFormat,
  type ImportFormatErrors,
  type ImportFormatTextField,
  type Option,
} from '@spend-tracker/domain';
import { useState, type ReactNode, type SubmitEvent } from 'react';
import { useAccounts, useImportFormats } from '../queries';

interface ImportFormatEditorProps {
  account: ApiSchemas['AccountResponse'];
  /** What to start from. Null starts from the suggestion. */
  format: ImportFormat | null;
  detected: DetectedFormat | null;
  busy: boolean;
  onChoose: (format: ImportFormat) => void;
  /** The other buttons. */
  children: ReactNode;
}

/** Shows the start of the file, and asks how to read it (FR-3.2, FR-3.3). */
export function ImportFormatEditor({ account, format, detected, busy, onChoose, children }: ImportFormatEditorProps) {
  const accounts = useAccounts();
  const others = (useImportFormats().data ?? []).filter((f) => f.accountId !== account.id);
  const [form, setForm] = useState(() => toImportFormatForm(format, detected));
  const [errors, setErrors] = useState<ImportFormatErrors>({});
  const columns = importColumnOptions(form, detected);

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    const result = readImportFormatForm(form);
    setErrors(result.ok ? {} : result.errors);
    if (result.ok) onChoose(result.format);
  };
  const copyFrom = (accountId: string) => {
    const copied = others.find((f) => String(f.accountId) === accountId);
    if (!copied) return;
    setForm(toImportFormatForm(copied.format, detected));
    setErrors({});
  };

  const control = (field: ImportFormatTextField) => ({
    id: field,
    value: form[field],
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [field]: e.target.value }),
    'aria-invalid': errors[field] !== undefined,
    'aria-describedby': `${field}-error`,
  });
  const field = (name: ImportFormatTextField, label: string, input: ReactNode) => (
    <div className="field">
      <label htmlFor={name}>{label}</label>
      {input}
      <span id={`${name}-error`} className="error">{errors[name]}</span>
    </div>
  );
  const select = (name: ImportFormatTextField, label: string, options: readonly Option[], none?: string) =>
    field(
      name,
      label,
      <select {...control(name)}>
        {none !== undefined && <option value="">{none}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>,
    );

  return (
    <form noValidate onSubmit={submit}>
      {detected && detected.sampleRows.length > 0 && (
        <div className="table-scroll">
          <table className="sample">
            <caption>The start of the file</caption>
            <thead>
              <tr>
                {detected.sampleRows[0]?.map((_, i) => (
                  <th key={i} scope="col">{importColumnName(detected, i)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {detected.sampleRows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, c) => (
                    <td key={c}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {others.length > 0 && (
        <div className="field">
          <label htmlFor="copyFrom">Use the format of another account (optional)</label>
          <select id="copyFrom" defaultValue="" onChange={(e) => copyFrom(e.target.value)}>
            <option value="">Don't use one</option>
            {others.map((f) => (
              <option key={f.accountId} value={f.accountId}>
                {accounts.data?.find((a) => a.id === f.accountId)?.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <h2>Columns</h2>
      <div className="fields">
        {select('date', 'Date', columns, 'Choose a column')}
        {select('dateFormat', 'Dates are written like', importDateFormats, 'Choose a date format')}
      </div>
      {detected?.dayAndMonthUnclear && (
        <p className="notice">These dates could be day first or month first. Check the date format before you go on.</p>
      )}
      <fieldset aria-describedby="description-error">
        <legend>Description</legend>
        {columns.map((c) => (
          <label key={c.value} className="check">
            <input type="checkbox" checked={form.description.includes(c.value)} onChange={() => setForm(toggleDescriptionColumn(form, c.value))} />
            {c.label}
          </label>
        ))}
        <span className="muted">If you choose more than one, they're joined in the order you tick them.</span>
        <span id="description-error" className="error">{errors.description}</span>
      </fieldset>
      <div className="fields">
        <div className="field">
          <label htmlFor="amountMode">Amounts are</label>
          <select
            id="amountMode" value={form.amountMode}
            onChange={(e) => setForm({ ...form, amountMode: e.target.value as ImportAmountMode })}
          >
            {importAmountModes.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
        {form.amountMode === 'debit_credit' ? (
          <>
            {select('debit', 'Money out', columns, 'Choose a column')}
            {select('credit', 'Money in', columns, 'Choose a column')}
          </>
        ) : (
          select('amount', 'Amount', columns, 'Choose a column')
        )}
        {form.amountMode === 'amount_indicator' && (
          <>
            {select('indicator', 'Column that says which way', columns, 'Choose a column')}
            {field('debitValue', 'Text for money out, such as D', <input {...control('debitValue')} autoComplete="off" />)}
            {field('creditValue', 'Text for money in, such as C', <input {...control('creditValue')} autoComplete="off" />)}
          </>
        )}
      </div>
      {form.amountMode === 'signed' && (
        <label className="check">
          <input type="checkbox" checked={form.invert} onChange={(e) => setForm({ ...form, invert: e.target.checked })} />
          Spending has no minus sign in this file
        </label>
      )}
      <div className="fields">
        {select('balance', 'Balance (optional)', columns, 'None')}
        {select('currency', 'Currency (optional)', columns, 'None')}
        {select('reference', 'Bank reference (optional)', columns, 'None')}
      </div>

      <h2>File details</h2>
      <label className="check">
        <input type="checkbox" checked={form.hasHeader} onChange={(e) => setForm({ ...form, hasHeader: e.target.checked })} />
        The first line holds column names
      </label>
      <div className="fields">
        {field('skipLines', 'Lines to skip at the start', <input {...control('skipLines')} inputMode="numeric" autoComplete="off" />)}
        {select('delimiter', 'Columns are separated by', importDelimiters)}
        {select('decimalSeparator', 'Decimal separator', importDecimalSeparators)}
        {select('thousandsSeparator', 'Thousands separator', importThousandsSeparators)}
        {select('encoding', 'Text encoding', importEncodings)}
        {select('quote', 'Text is quoted with', importQuotes)}
      </div>

      {Object.keys(errors).length > 0 && <p role="alert" className="error">Please fix the problems above.</p>}
      <div className="actions">
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Saving…' : 'Read the file'}
        </button>
        {children}
      </div>
    </form>
  );
}
