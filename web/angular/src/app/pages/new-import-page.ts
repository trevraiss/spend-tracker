// SPDX-License-Identifier: AGPL-3.0-only

import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { uploadFile } from '@spend-tracker/api-client';
import { importFileProblem, problemMessages } from '@spend-tracker/domain';
import { AdminOnly } from '../components/admin-only';
import { Loading } from '../components/loading';
import { accountsResource } from '../core/accounts';
import { AppRuntime } from '../core/app-runtime';

@Component({
  selector: 'st-new-import',
  imports: [Loading, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (accounts.error()) {
      <p role="alert" class="error">We couldn't load the accounts.</p>
    } @else if (!accounts.hasValue()) {
      <st-loading />
    } @else if (open().length === 0) {
      <p>Every import belongs to an account. <a routerLink="/accounts/new">Add an account</a> first.</p>
    } @else {
      <form novalidate (submit)="upload($event)">
        <div class="field">
          <label for="account">Account</label>
          <select id="account" aria-describedby="account-error" [attr.aria-invalid]="!!errors().account" (change)="chooseAccount($event)">
            <option value="">Choose an account</option>
            @for (a of open(); track a.id) {
              <option [value]="a.id" [selected]="a.id === accountId()">{{ a.name }} ({{ a.currency }})</option>
            }
          </select>
          <span id="account-error" class="error">{{ errors().account }}</span>
        </div>
        <div class="field">
          <label for="file">CSV file from your bank</label>
          <input
            id="file" type="file" accept=".csv,.txt,text/csv" aria-describedby="file-error"
            [attr.aria-invalid]="!!errors().file" (change)="chooseFile($event)"
          />
          <span class="muted">Up to 10 MB. You can check everything before it's imported.</span>
          <span id="file-error" class="error">{{ errors().file }}</span>
        </div>
        @for (problem of problems(); track problem) {
          <p role="alert" class="error">{{ problem }}</p>
        }
        <div class="actions">
          <button type="submit" class="primary" [disabled]="uploading()">{{ uploading() ? 'Uploading…' : 'Upload' }}</button>
          <a class="button" routerLink="/imports">Cancel</a>
        </div>
      </form>
    }
  `,
})
export class NewImport {
  readonly #runtime = inject(AppRuntime);
  readonly #router = inject(Router);

  protected readonly accounts = accountsResource();
  protected readonly open = computed(() => (this.accounts.hasValue() ? this.accounts.value().filter((a) => !a.archived) : []));
  protected readonly accountId = signal<number | undefined>(undefined);
  protected readonly file = signal<File | undefined>(undefined);
  protected readonly errors = signal<{ account?: string; file?: string }>({});
  protected readonly problems = signal<readonly string[]>([]);
  protected readonly uploading = signal(false);

  protected chooseAccount(event: Event): void {
    this.accountId.set(Number((event.target as HTMLSelectElement).value) || undefined);
  }

  protected chooseFile(event: Event): void {
    this.file.set((event.target as HTMLInputElement).files?.[0]);
  }

  protected async upload(event: Event): Promise<void> {
    event.preventDefault();
    this.problems.set([]);
    const accountId = this.accountId();
    const file = this.file();
    const fileProblem = importFileProblem(file);
    this.errors.set({ ...(accountId ? {} : { account: 'Choose an account.' }), ...(fileProblem ? { file: fileProblem } : {}) });
    if (!accountId || !file || fileProblem) return;

    this.uploading.set(true);
    try {
      const { data, error } = await this.#runtime.api.POST('/api/admin/imports', { body: { accountId, fileName: file.name } });
      if (data) {
        await uploadFile(data, file);
        await this.#router.navigate(['/imports', data.id]);
        return;
      }
      const reasons = problemMessages(error);
      this.problems.set(reasons.length > 0 ? reasons : ["We couldn't start the import. Please try again."]);
    } catch {
      this.problems.set(["We couldn't upload the file. Please try again."]);
    }
    this.uploading.set(false);
  }
}

@Component({
  selector: 'st-new-import-page',
  imports: [AdminOnly, NewImport],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card form">
      <h1>Import a file</h1>
      <st-admin-only><ng-template><st-new-import /></ng-template></st-admin-only>
    </section>
  `,
})
export class NewImportPage {}
