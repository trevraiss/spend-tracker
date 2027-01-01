// SPDX-License-Identifier: AGPL-3.0-only

import { ChangeDetectionStrategy, Component, computed, inject, input, signal, type OnInit } from '@angular/core';
import type { ApiSchemas } from '@spend-tracker/api-client';
import { count, formatDate, formatMoney, importSummary } from '@spend-tracker/domain';
import { AppRuntime } from '../core/app-runtime';
import { Loading } from './loading';

/** What was found in the file, and the rows that couldn't be read. */
@Component({
  selector: 'st-import-findings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ul class="plain">
      @for (line of summary(); track line) {
        <li>{{ line }}</li>
      }
    </ul>
    @if (item().problems.length > 0) {
      <details>
        <summary>Rows that couldn't be read</summary>
        <ul>
          @for (p of item().problems; track p.line) {
            <li>Line {{ p.line }}: {{ p.reason }}</li>
          }
        </ul>
        @if (counts().unreadable > item().problems.length) {
          <p class="muted">Only the first {{ item().problems.length }} are listed.</p>
        }
      </details>
    }
  `,
})
export class ImportFindings {
  readonly item = input.required<ApiSchemas['ImportResponse']>();
  readonly counts = input.required<ApiSchemas['ImportCounts']>();
  protected readonly summary = computed(() => importSummary(this.counts(), this.item().status));
}

/** An import's transactions, a page at a time. */
@Component({
  selector: 'st-import-transactions',
  imports: [Loading],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (total() > 0) {
      <section aria-labelledby="transactions-heading">
        <h2 id="transactions-heading">Transactions</h2>
        @if (failed()) {
          <p role="alert" class="error">We couldn't load the transactions.</p>
        }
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
                    <td>{{ t.description }}</td>
                    <td class="number">{{ money(t.amount) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          @if (rows().length < total()) {
            <div class="row">
              <span class="muted">Showing {{ rows().length.toLocaleString('en-AU') }} of {{ totalText() }}</span>
              <button type="button" [disabled]="loading()" (click)="loadMore()">Show more</button>
            </div>
          }
        } @else if (loading()) {
          <st-loading />
        }
      </section>
    }
  `,
})
export class ImportTransactions implements OnInit {
  readonly #runtime = inject(AppRuntime);

  readonly id = input.required<number>();
  readonly total = input.required<number>();
  readonly currency = input.required<string>();

  protected readonly rows = signal<readonly ApiSchemas['ImportedTransaction'][]>([]);
  protected readonly loading = signal(false);
  protected readonly failed = signal(false);
  protected readonly totalText = computed(() => count(this.total(), 'transaction'));
  protected readonly date = (date: string) => formatDate(date);
  protected readonly money = (amount: number) => formatMoney(amount, this.currency());

  ngOnInit(): void {
    void this.loadMore();
  }

  protected async loadMore(): Promise<void> {
    if (this.total() === 0) return;
    this.loading.set(true);
    this.failed.set(false);
    try {
      const { data } = await this.#runtime.api.GET('/api/admin/imports/{id}/transactions', {
        params: { path: { id: this.id() }, query: { after: this.rows().at(-1)?.id ?? 0 } },
      });
      if (data) this.rows.update((rows) => [...rows, ...data]);
      this.failed.set(!data);
    } catch {
      this.failed.set(true);
    }
    this.loading.set(false);
  }
}
