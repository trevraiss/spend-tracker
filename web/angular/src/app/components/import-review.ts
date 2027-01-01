// SPDX-License-Identifier: AGPL-3.0-only

import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import type { ApiSchemas } from '@spend-tracker/api-client';
import { count, formatDate, formatMoney } from '@spend-tracker/domain';
import { possibleDuplicatesResource } from '../core/imports';
import { ImportFindings, ImportTransactions } from './import-transactions';
import { Loading } from './loading';

/** Shows what will be imported, and asks about each possible duplicate. The other buttons go inside it. */
@Component({
  selector: 'st-import-review',
  imports: [ImportFindings, ImportTransactions, Loading],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <st-import-findings [item]="item()" [counts]="counts()" />
    @if (counts().possibleDuplicates > 0) {
      <section aria-labelledby="duplicates-heading">
        <h2 id="duplicates-heading">Possible duplicates</h2>
        <p>These look like transactions the account already has. Tick any that you don't want to import.</p>
        @if (duplicates.error()) {
          <p role="alert" class="error">We couldn't load the possible duplicates.</p>
        } @else if (!duplicates.hasValue()) {
          <st-loading />
        } @else {
          <div class="actions">
            <button type="button" (click)="skipAll(duplicates.value())">Leave out all</button>
            <button type="button" (click)="skipAll([])">Import all</button>
          </div>
          <div class="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Leave out</th>
                  <th scope="col">In this file</th>
                  <th scope="col">Already in the account</th>
                  <th scope="col" class="number">Amount</th>
                </tr>
              </thead>
              <tbody>
                @for (d of duplicates.value(); track d.id) {
                  <tr>
                    <td>
                      <input
                        type="checkbox" [checked]="skip().has(d.id)" (change)="toggle(d.id)"
                        [attr.aria-label]="'Leave out ' + d.description + ', ' + date(d.date)"
                      />
                    </td>
                    <td>
                      {{ d.description }}
                      <div class="muted">{{ date(d.date) }}</div>
                    </td>
                    <td>
                      @if (d.possibleDuplicateOf; as other) {
                        {{ other.description }}
                        <div class="muted">{{ date(other.date) }}</div>
                      }
                    </td>
                    <td class="number">{{ money(d.amount) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </section>
    }
    <div class="actions">
      <button
        type="button" class="primary" [disabled]="busy() || (counts().possibleDuplicates > 0 && !duplicates.hasValue())"
        (click)="commit.emit([...skip()])"
      >
        {{ importing() === 0 ? 'Finish without importing anything' : 'Import ' + importingText() }}
      </button>
      <ng-content />
    </div>
    <st-import-transactions [id]="item().id" [total]="counts().transactions" [currency]="currency()" />
  `,
})
export class ImportReview {
  readonly item = input.required<ApiSchemas['ImportResponse']>();
  readonly counts = input.required<ApiSchemas['ImportCounts']>();
  readonly currency = input.required<string>();
  readonly busy = input.required<boolean>();
  /** The possible duplicates to leave out. */
  readonly commit = output<number[]>();

  protected readonly duplicates = possibleDuplicatesResource(computed(() => this.item().id));
  protected readonly skip = signal<ReadonlySet<number>>(new Set());
  protected readonly importing = computed(() => this.counts().transactions - this.skip().size);
  protected readonly importingText = computed(() => count(this.importing(), 'transaction'));
  protected readonly date = (date: string) => formatDate(date);
  protected readonly money = (amount: number) => formatMoney(amount, this.currency());

  protected toggle(id: number): void {
    this.skip.update((now) => new Set(now.has(id) ? [...now].filter((s) => s !== id) : [...now, id]));
  }

  protected skipAll(duplicates: readonly { readonly id: number }[]): void {
    this.skip.set(new Set(duplicates.map((d) => d.id)));
  }
}
