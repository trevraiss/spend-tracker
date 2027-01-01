// SPDX-License-Identifier: AGPL-3.0-only

import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { Loading } from '../components/loading';
import { TransactionList } from '../components/transaction-list';
import { accountsResource } from '../core/accounts';

@Component({
  selector: 'st-transactions-page',
  imports: [Loading, TransactionList],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card">
      <h1>Transactions</h1>
      @if (accounts.error()) {
        <p role="alert" class="error">We couldn't load the accounts.</p>
      } @else if (!accounts.hasValue()) {
        <st-loading />
      } @else {
        <div class="field filter">
          <label for="account">Account</label>
          <select id="account" #choice (change)="choose(choice.value)">
            <option value="" [selected]="!selected()">All accounts</option>
            @for (a of accounts.value(); track a.id) {
              <option [value]="a.id" [selected]="a.id === selected()?.id">{{ a.archived ? a.name + ' (archived)' : a.name }}</option>
            }
          </select>
        </div>
        <st-transaction-list [accounts]="accounts.value()" [selected]="selected()" />
      }
    </section>
  `,
})
export class TransactionsPage {
  readonly #router = inject(Router);

  /** From the address, so a filtered list can be linked to and survives a reload. */
  readonly account = input<string>();

  protected readonly accounts = accountsResource();
  protected readonly selected = computed(() =>
    this.accounts.hasValue() ? this.accounts.value().find((a) => String(a.id) === this.account()) : undefined,
  );

  protected choose(account: string): void {
    void this.#router.navigate(['/transactions'], { queryParams: account ? { account } : {} });
  }
}
