// SPDX-License-Identifier: AGPL-3.0-only

import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import type { ApiSchemas } from '@spend-tracker/api-client';
import { formatBaseAmount, formatDate, formatMoney } from '@spend-tracker/domain';
import { AppRuntime } from '../core/app-runtime';
import { Loading } from './loading';

/** Transactions, newest first and a page at a time. */
@Component({
  selector: 'st-transaction-list',
  imports: [Loading],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (rows().length > 0) {
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Description</th>
              <th scope="col" class="number">Amount</th>
            </tr>
          </thead>
          <tbody>
            @for (t of rows(); track t.id) {
              <tr>
                <td class="nowrap">{{ date(t.date) }}</td>
                <td>
                  {{ t.description }}
                  @if (!selected()) {
                    <div class="muted">{{ nameOf(t.accountId) }}</div>
                  }
                </td>
                <td class="number nowrap">
                  {{ money(t.amount, t.currency) }}
                  @if (t.inBase) {
                    <div class="muted">{{ t.inBase }}</div>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    } @else if (loading()) {
      <st-loading />
    } @else if (!failed()) {
      <p>{{ selected() ? 'This account has no transactions yet.' : 'No transactions yet.' }}</p>
    }
    @if (failed()) {
      <p role="alert" class="error">We couldn't load the transactions. Please try again.</p>
    }
    @if (more() || failed()) {
      <button type="button" [disabled]="loading()" (click)="loadMore()">{{ rows().length === 0 ? 'Try again' : 'Show more' }}</button>
    }
  `,
})
export class TransactionList {
  readonly #runtime = inject(AppRuntime);

  readonly accounts = input.required<readonly ApiSchemas['AccountResponse'][]>();
  readonly selected = input<ApiSchemas['AccountResponse']>();

  protected readonly rows = signal<readonly (ApiSchemas['Transaction'] & { readonly inBase: string | undefined })[]>([]);
  protected readonly more = signal(false);
  protected readonly loading = signal(true);
  protected readonly failed = signal(false);
  protected readonly date = (date: string) => formatDate(date);
  protected readonly money = (amount: number, currency: string) => formatMoney(amount, currency);
  protected readonly nameOf = (id: number) => this.accounts().find((a) => a.id === id)?.name;

  readonly #accountId = computed(() => this.selected()?.id);
  /** Goes up with each request, so an answer for the account chosen before this one is ignored. */
  #request = 0;

  constructor() {
    effect(() => {
      this.#accountId();
      untracked(() => {
        this.rows.set([]);
        this.more.set(false);
        void this.loadMore();
      });
    });
  }

  protected async loadMore(): Promise<void> {
    const request = ++this.#request;
    const accountId = this.#accountId();
    const last = this.rows().at(-1);
    this.loading.set(true);
    this.failed.set(false);
    const page = await this.#load({
      ...(accountId === undefined ? {} : { accountId }),
      ...(last ? { afterDate: last.date, afterId: last.id } : {}),
    });
    if (request !== this.#request) return;
    if (page) {
      this.rows.update((rows) => [...rows, ...page.transactions.map((t) => ({ ...t, inBase: formatBaseAmount(t, page.baseCurrency) }))]);
      this.more.set(page.more);
    }
    this.failed.set(!page);
    this.loading.set(false);
  }

  async #load(query: { accountId?: number; afterDate?: string; afterId?: number }): Promise<ApiSchemas['TransactionPage'] | undefined> {
    try {
      return (await this.#runtime.api.GET('/api/transactions', { params: { query } })).data;
    } catch {
      return undefined;
    }
  }
}
