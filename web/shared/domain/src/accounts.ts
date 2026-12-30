// SPDX-License-Identifier: AGPL-3.0-only
// The account form's rules, shared so both apps accept, refuse and send exactly the same things.

/** In display order. */
export const accountTypes = [
  { value: 'transaction', label: 'Transaction' },
  { value: 'savings', label: 'Savings' },
  { value: 'credit', label: 'Credit card' },
  { value: 'other', label: 'Other' },
] as const;

export type AccountType = (typeof accountTypes)[number]['value'];

export function accountTypeLabel(type: AccountType): string {
  return accountTypes.find((t) => t.value === type)?.label ?? type;
}

/** The fields an admin can set, as the API sends and receives them. */
export interface AccountDetails {
  readonly name: string;
  readonly institution: string | null;
  readonly type: AccountType;
  readonly currency: string;
  readonly openingBalance: number | null;
  /** yyyy-mm-dd */
  readonly openingBalanceDate: string | null;
}

/** What the form's controls hold: always text. */
export type AccountFormValues = { readonly [Field in keyof AccountDetails]: string };
export type AccountFormErrors = { readonly [Field in keyof AccountDetails]?: string };

const fields = ['name', 'institution', 'type', 'currency', 'openingBalance', 'openingBalanceDate'] as const satisfies readonly (keyof AccountDetails)[];

export const emptyAccountForm: AccountFormValues = {
  name: '',
  institution: '',
  type: 'transaction',
  currency: '',
  openingBalance: '',
  openingBalanceDate: '',
};

export function toAccountForm(account: AccountDetails): AccountFormValues {
  return {
    name: account.name,
    institution: account.institution ?? '',
    type: account.type,
    currency: account.currency,
    openingBalance: account.openingBalance === null ? '' : String(account.openingBalance),
    openingBalanceDate: account.openingBalanceDate ?? '',
  };
}

export type AccountFormResult =
  | { readonly ok: true; readonly details: AccountDetails }
  | { readonly ok: false; readonly errors: AccountFormErrors };

/** Checks what the API can't tell apart or would refuse outright. The API still checks everything. */
export function readAccountForm(values: AccountFormValues): AccountFormResult {
  const errors: { -readonly [Field in keyof AccountFormErrors]: AccountFormErrors[Field] } = {};
  const name = values.name.trim();
  const type = accountTypes.find((t) => t.value === values.type)?.value;
  const balanceText = values.openingBalance.trim();
  const openingBalance = balanceText === '' ? null : parseAmount(balanceText);
  const openingBalanceDate = values.openingBalanceDate === '' ? null : values.openingBalanceDate;

  if (name === '') errors.name = 'Enter a name.';
  if (!type) errors.type = 'Choose a type.';
  if (values.currency === '') errors.currency = 'Choose a currency.';
  if (openingBalance === undefined) {
    errors.openingBalance = 'Enter an amount such as 1,234.50 or -200.';
  } else if (openingBalance === null && openingBalanceDate !== null) {
    errors.openingBalance = 'Enter the balance on this date, or remove the date.';
  } else if (openingBalance !== null && openingBalanceDate === null) {
    errors.openingBalanceDate = 'Enter the date of the opening balance.';
  }

  if (!type || openingBalance === undefined || Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    details: { name, institution: values.institution.trim() || null, type, currency: values.currency, openingBalance, openingBalanceDate },
  };
}

/** The API's field errors (RFC 9457 validation problem), or undefined if the answer has none for this form. */
export function accountErrorsFromApi(problem: unknown): AccountFormErrors | undefined {
  const errors = (problem as { errors?: Record<string, unknown> } | null | undefined)?.errors;
  if (!errors) return undefined;
  const found = fields.flatMap((field) => {
    const messages = errors[field];
    return Array.isArray(messages) && typeof messages[0] === 'string' ? [[field, messages[0]] as const] : [];
  });
  return found.length > 0 ? Object.fromEntries(found) : undefined;
}

/**
 * Reads an amount typed with a decimal point and up to 4 decimals. Commas are allowed only as thousands separators,
 * so "1,5" is refused rather than read as 15.
 */
export function parseAmount(text: string): number | undefined {
  return /^-?(\d+|\d{1,3}(,\d{3})+)(\.\d{1,4})?$/.test(text) ? Number(text.replaceAll(',', '')) : undefined;
}
