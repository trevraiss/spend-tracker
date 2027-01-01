// SPDX-License-Identifier: AGPL-3.0-only

import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatDateTime, importStatusLabel, importSummary, type ImportCounts, type ImportStatus } from '@spend-tracker/domain';
import { AdminOnly } from '../components/admin-only';
import { Loading } from '../components/loading';
import { accountsResource } from '../core/accounts';
import { injectCurrentUser } from '../core/current-user';
import { importsResource } from '../core/imports';

@Component({
  selector: 'st-import-list',
  imports: [Loading, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (imports.error() || accounts.error()) {
      <p role="alert" class="error">We couldn't load the imports.</p>
    } @else if (!imports.hasValue() || !accounts.hasValue()) {
      <st-loading />
    } @else if (imports.value().length === 0) {
      <p>No imports yet.</p>
    } @else {
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">File</th>
              <th scope="col">Account</th>
              <th scope="col">Started</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            @for (item of imports.value(); track item.id) {
              <tr>
                <th scope="row"><a [routerLink]="['/imports', item.id]">{{ item.fileName }}</a></th>
                <td>{{ accountName(item.accountId) }}</td>
                <td>{{ dateTime(item.createdAt) }}</td>
                <td>
                  {{ statusLabel(item.status) }}
                  @if (item.counts && (item.status === 'committed' || item.status === 'ready_for_review')) {
                    <div class="muted">{{ summary(item.counts, item.status) }}</div>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
  `,
})
export class ImportList {
  protected readonly imports = importsResource();
  protected readonly accounts = accountsResource();
  protected readonly statusLabel = importStatusLabel;
  protected readonly dateTime = (timestamp: string) => formatDateTime(timestamp);
  protected readonly summary = (counts: ImportCounts, status: ImportStatus) => importSummary(counts, status).join(', ');

  protected accountName(id: number): string | undefined {
    return this.accounts.hasValue() ? this.accounts.value().find((a) => a.id === id)?.name : undefined;
  }
}

@Component({
  selector: 'st-imports-page',
  imports: [AdminOnly, ImportList, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card">
      <header class="row">
        <h1>Imports</h1>
        @if (isAdmin()) {
          <a class="button primary" routerLink="/imports/new">Import a file</a>
        }
      </header>
      <st-admin-only><ng-template><st-import-list /></ng-template></st-admin-only>
    </section>
  `,
})
export class ImportsPage {
  protected readonly isAdmin = injectCurrentUser().isAdmin;
}
