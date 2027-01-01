// SPDX-License-Identifier: AGPL-3.0-only

import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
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
import { Loading } from '../components/loading';
import { accountsResource } from '../core/accounts';
import { AppRuntime } from '../core/app-runtime';
import { injectCurrentUser } from '../core/current-user';

/** Adds an account at /accounts/new, or edits one at /accounts/:id/edit. */
@Component({
  selector: 'st-account-form-page',
  imports: [Loading, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card form">
      <h1>{{ id() === undefined ? 'Add account' : 'Edit account' }}</h1>
      @if (me.error() || accounts.error()) {
        <p role="alert" class="error">We couldn't load this page.</p>
      } @else if (!me.hasValue() || !accounts.hasValue()) {
        <st-loading />
      } @else if (!isAdmin()) {
        <p>Only an admin can change accounts.</p>
      } @else if (id() !== undefined && !account()) {
        <p>This account doesn't exist.</p>
      } @else {
        <form novalidate (submit)="save($event)">
          <div class="field">
            <label for="name">Name</label>
            <input
              id="name" name="name" autocomplete="off" aria-describedby="name-error"
              [value]="values().name" [attr.aria-invalid]="!!errors().name" (input)="set('name', $event)"
            />
            <span id="name-error" class="error">{{ errors().name }}</span>
          </div>
          <div class="field">
            <label for="institution">Bank or institution (optional)</label>
            <input
              id="institution" name="institution" autocomplete="off" aria-describedby="institution-error"
              [value]="values().institution" [attr.aria-invalid]="!!errors().institution" (input)="set('institution', $event)"
            />
            <span id="institution-error" class="error">{{ errors().institution }}</span>
          </div>
          <div class="field">
            <label for="type">Type</label>
            <select id="type" name="type" aria-describedby="type-error" [attr.aria-invalid]="!!errors().type" (change)="set('type', $event)">
              @for (t of types; track t.value) {
                <option [value]="t.value" [selected]="t.value === values().type">{{ t.label }}</option>
              }
            </select>
            <span id="type-error" class="error">{{ errors().type }}</span>
          </div>
          <div class="field">
            <label for="currency">Currency</label>
            <select
              id="currency" name="currency" aria-describedby="currency-error"
              [attr.aria-invalid]="!!errors().currency" (change)="set('currency', $event)"
            >
              <option value="" [selected]="values().currency === ''">Choose a currency</option>
              @for (c of currencies; track c.code) {
                <option [value]="c.code" [selected]="c.code === values().currency">{{ c.label }}</option>
              }
            </select>
            <span id="currency-error" class="error">{{ errors().currency }}</span>
          </div>
          <div class="field">
            <label for="openingBalance">Opening balance (optional)</label>
            <input
              id="openingBalance" name="openingBalance" autocomplete="off" aria-describedby="openingBalance-error"
              [value]="values().openingBalance" [attr.aria-invalid]="!!errors().openingBalance" (input)="set('openingBalance', $event)"
            />
            <span class="muted">Use a minus sign for money owed, such as -200.</span>
            <span id="openingBalance-error" class="error">{{ errors().openingBalance }}</span>
          </div>
          <div class="field">
            <label for="openingBalanceDate">Opening balance date</label>
            <input
              id="openingBalanceDate" name="openingBalanceDate" type="date" aria-describedby="openingBalanceDate-error"
              [value]="values().openingBalanceDate" [attr.aria-invalid]="!!errors().openingBalanceDate" (input)="set('openingBalanceDate', $event)"
            />
            <span id="openingBalanceDate-error" class="error">{{ errors().openingBalanceDate }}</span>
          </div>
          @if (hasErrors()) {
            <p role="alert" class="error">Please fix the problems above.</p>
          }
          @if (failed()) {
            <p role="alert" class="error">We couldn't save the account. Please try again.</p>
          }
          <div class="actions">
            <button type="submit" class="primary" [disabled]="saving()">{{ saving() ? 'Saving…' : 'Save' }}</button>
            <a class="button" routerLink="/accounts">Cancel</a>
          </div>
        </form>
      }
    </section>
  `,
})
export class AccountFormPage {
  readonly #runtime = inject(AppRuntime);
  readonly #router = inject(Router);
  readonly #user = injectCurrentUser();

  /** From the route; undefined when adding. */
  readonly id = input<string>();

  protected readonly types = accountTypes;
  protected readonly currencies = currencyOptions();
  protected readonly me = this.#user.profile;
  protected readonly isAdmin = this.#user.isAdmin;
  protected readonly accounts = accountsResource();
  protected readonly account = computed(() =>
    this.accounts.hasValue() ? this.accounts.value().find((a) => String(a.id) === this.id()) : undefined,
  );
  protected readonly values = linkedSignal<AccountFormValues>(() => {
    const account = this.account();
    return account ? toAccountForm(account) : emptyAccountForm;
  });
  protected readonly errors = signal<AccountFormErrors>({});
  protected readonly hasErrors = computed(() => Object.keys(this.errors()).length > 0);
  protected readonly failed = signal(false);
  protected readonly saving = signal(false);

  protected set(field: keyof AccountFormValues, event: Event): void {
    const { value } = event.target as HTMLInputElement | HTMLSelectElement;
    this.values.update((values) => ({ ...values, [field]: value }));
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    this.failed.set(false);
    const form = readAccountForm(this.values());
    this.errors.set(form.ok ? {} : form.errors);
    if (!form.ok) return;

    this.saving.set(true);
    const account = this.account();
    try {
      const { data, error } = account
        ? await this.#runtime.api.PUT('/api/admin/accounts/{id}', { params: { path: { id: account.id } }, body: form.details })
        : await this.#runtime.api.POST('/api/admin/accounts', { body: form.details });
      if (data) {
        await this.#router.navigateByUrl('/accounts');
        return;
      }
      const fieldErrors = accountErrorsFromApi(error);
      this.errors.set(fieldErrors ?? {});
      this.failed.set(!fieldErrors);
    } catch {
      this.failed.set(true);
    }
    this.saving.set(false);
  }
}
