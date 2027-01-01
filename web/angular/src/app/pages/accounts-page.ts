// SPDX-License-Identifier: AGPL-3.0-only

import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { accountTypeLabel, formatDate, formatMoney } from '@spend-tracker/domain';
import { Loading } from '../components/loading';
import { accountsResource } from '../core/accounts';
import { AppRuntime } from '../core/app-runtime';
import { injectCurrentUser } from '../core/current-user';

@Component({
  selector: 'st-accounts-page',
  imports: [Loading, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card">
      <header class="row">
        <h1>Accounts</h1>
        @if (isAdmin()) {
          <a class="button primary" routerLink="/accounts/new">Add account</a>
        }
      </header>
      @if (changeFailed()) {
        <p role="alert" class="error">We couldn't change the account. Please try again.</p>
      }
      @if (accounts.error()) {
        <p role="alert" class="error">We couldn't load the accounts.</p>
      } @else if (!accounts.hasValue()) {
        <st-loading />
      } @else {
        @if (archivedCount() > 0) {
          <label class="check">
            <input type="checkbox" [checked]="showArchived()" (change)="showArchived.set(!showArchived())" />
            Show archived ({{ archivedCount() }})
          </label>
        }
        @if (visible().length === 0) {
          <p>{{ all().length === 0 ? 'No accounts yet.' : 'Every account is archived.' }}</p>
        } @else {
          <div class="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Type</th>
                  <th scope="col">Currency</th>
                  <th scope="col" class="number">Opening balance</th>
                  @if (isAdmin()) {
                    <th scope="col">Actions</th>
                  }
                </tr>
              </thead>
              <tbody>
                @for (account of visible(); track account.id) {
                  <tr>
                    <th scope="row">
                      <a routerLink="/transactions" [queryParams]="{ account: account.id }">{{ account.name }}</a>
                      @if (account.archived) {
                        <span class="tag">Archived</span>
                      }
                      @if (account.institution) {
                        <div class="muted">{{ account.institution }}</div>
                      }
                    </th>
                    <td>{{ typeLabel(account.type) }}</td>
                    <td>{{ account.currency }}</td>
                    <td class="number">
                      @if (account.openingBalance !== null) {
                        {{ money(account.openingBalance, account.currency) }}
                      }
                      @if (account.openingBalanceDate !== null) {
                        <div class="muted">{{ date(account.openingBalanceDate) }}</div>
                      }
                    </td>
                    @if (isAdmin()) {
                      <td>
                        <div class="actions">
                          <a class="button" [routerLink]="['/accounts', account.id, 'edit']" [attr.aria-label]="'Edit ' + account.name">Edit</a>
                          <button
                            type="button"
                            [disabled]="changing()"
                            [attr.aria-label]="(account.archived ? 'Restore ' : 'Archive ') + account.name"
                            (click)="setArchived(account.id, !account.archived)"
                          >
                            {{ account.archived ? 'Restore' : 'Archive' }}
                          </button>
                        </div>
                      </td>
                    }
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      }
    </section>
  `,
})
export class AccountsPage {
  readonly #runtime = inject(AppRuntime);

  protected readonly isAdmin = injectCurrentUser().isAdmin;
  protected readonly accounts = accountsResource();
  protected readonly showArchived = signal(false);
  protected readonly changing = signal(false);
  protected readonly changeFailed = signal(false);
  protected readonly all = computed(() => (this.accounts.hasValue() ? this.accounts.value() : []));
  protected readonly archivedCount = computed(() => this.all().filter((a) => a.archived).length);
  protected readonly visible = computed(() => (this.showArchived() ? this.all() : this.all().filter((a) => !a.archived)));

  protected readonly typeLabel = accountTypeLabel;
  protected readonly money = (amount: number, currency: string) => formatMoney(amount, currency);
  protected readonly date = (date: string) => formatDate(date);

  protected async setArchived(id: number, archived: boolean): Promise<void> {
    this.changing.set(true);
    this.changeFailed.set(false);
    const params = { path: { id } };
    try {
      const { data } = archived
        ? await this.#runtime.api.POST('/api/admin/accounts/{id}/archive', { params })
        : await this.#runtime.api.POST('/api/admin/accounts/{id}/restore', { params });
      this.changeFailed.set(!data);
    } catch {
      this.changeFailed.set(true);
    }
    this.changing.set(false);
    this.accounts.reload();
  }
}
