// SPDX-License-Identifier: AGPL-3.0-only

import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { count, formatDateTime, importStatusLabel, problemMessages, type ImportFormat } from '@spend-tracker/domain';
import { AdminOnly } from '../components/admin-only';
import { ImportFormatEditor } from '../components/import-format-editor';
import { ImportReview } from '../components/import-review';
import { ImportFindings, ImportTransactions } from '../components/import-transactions';
import { Loading } from '../components/loading';
import { accountsResource } from '../core/accounts';
import { AppRuntime } from '../core/app-runtime';
import { importResource } from '../core/imports';

@Component({
  selector: 'st-import-steps',
  imports: [ImportFindings, ImportFormatEditor, ImportReview, ImportTransactions, Loading, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (missing()) {
      <p>This import doesn't exist.</p>
    } @else if (loaded(); as l) {
      <header>
        <h1>{{ l.item.fileName }}<span class="tag">{{ statusLabel(l.item.status) }}</span></h1>
        <p class="muted">{{ l.account.name }} · {{ dateTime(l.item.createdAt) }}</p>
      </header>
      @for (problem of problems(); track problem) {
        <p role="alert" class="error">{{ problem }}</p>
      }

      @switch (l.item.status) {
        @case ('awaiting_upload') {
          <p role="status">Waiting for the file. If the upload didn't finish, cancel this import and try again.</p>
          <div class="actions"><button type="button" [disabled]="busy()" (click)="cancel()">Cancel import</button></div>
        }
        @case ('reading') {
          <p role="status">Reading the file. This usually takes a few seconds.</p>
          <div class="actions"><button type="button" [disabled]="busy()" (click)="cancel()">Cancel import</button></div>
        }
        @case ('awaiting_format') {
          @if (l.item.error) {
            <p role="alert" class="error">{{ l.item.error }}</p>
          }
          <p>
            {{ l.item.detected?.suggestion
              ? 'Check that we understood the file. You only need to do this once for each account.'
              : "We couldn't work out this file. Choose what each column holds." }}
          </p>
          <st-import-format-editor
            [account]="l.account" [format]="lastFormat()" [detected]="l.item.detected" [busy]="busy()" (choose)="chooseFormat($event)"
          >
            <button type="button" [disabled]="busy()" (click)="cancel()">Cancel import</button>
          </st-import-format-editor>
        }
        @case ('ready_for_review') {
          @if (changingFormat()) {
            <st-import-format-editor
              [account]="l.account" [format]="lastFormat() ?? l.item.format" [detected]="l.item.detected" [busy]="busy()" (choose)="chooseFormat($event)"
            >
              <button type="button" [disabled]="busy()" (click)="changingFormat.set(false)">Back to review</button>
            </st-import-format-editor>
          } @else if (l.item.counts; as counts) {
            <st-import-review [item]="l.item" [counts]="counts" [currency]="l.account.currency" [busy]="busy()" (commit)="commit($event)">
              <button type="button" [disabled]="busy()" (click)="changingFormat.set(true)">Change how it was read</button>
              <button type="button" [disabled]="busy()" (click)="cancel()">Cancel import</button>
            </st-import-review>
          }
        }
        @case ('committed') {
          @if (l.item.counts; as counts) {
            <st-import-findings [item]="l.item" [counts]="counts" />
            @if (confirmingUndo()) {
              <div role="group" aria-label="Undo this import?">
                <p>This deletes {{ transactions(counts.transactions) }} from {{ l.account.name }}. To get them back, import the file again.</p>
                <div class="actions">
                  <button type="button" class="danger" [disabled]="busy()" (click)="undo()">Delete them</button>
                  <button type="button" [disabled]="busy()" (click)="confirmingUndo.set(false)">Keep them</button>
                </div>
              </div>
            } @else {
              <div class="actions"><button type="button" (click)="confirmingUndo.set(true)">Undo import</button></div>
            }
            <st-import-transactions [id]="l.item.id" [total]="counts.transactions" [currency]="l.account.currency" />
          }
        }
        @case ('failed') {
          <p class="error">{{ l.item.error }}</p>
          <div class="actions"><a class="button" routerLink="/imports/new">Import a file</a></div>
        }
        @case ('cancelled') {
          <p>This import was cancelled. Nothing was imported.</p>
          <div class="actions"><a class="button" routerLink="/imports/new">Import a file</a></div>
        }
        @case ('rolled_back') {
          <p>This import was undone, and its transactions were deleted.</p>
          <div class="actions"><a class="button" routerLink="/imports/new">Import a file</a></div>
        }
      }
    } @else if (item.error() || accounts.error()) {
      <p role="alert" class="error">We couldn't load this import.</p>
    } @else {
      <st-loading />
    }
  `,
})
export class ImportSteps {
  readonly #runtime = inject(AppRuntime);

  readonly id = input.required<string>();

  readonly #import = importResource(this.id);
  protected readonly item = this.#import.item;
  protected readonly accounts = accountsResource();
  protected readonly missing = computed(() => this.item.hasValue() && this.item.value() === null);
  protected readonly loaded = computed(() => {
    const item = this.item.hasValue() ? this.item.value() : null;
    const account = this.accounts.hasValue() ? this.accounts.value().find((a) => a.id === item?.accountId) : undefined;
    return item && account ? { item, account } : null;
  });
  protected readonly problems = signal<readonly string[]>([]);
  protected readonly busy = signal(false);
  protected readonly changingFormat = signal(false);
  protected readonly confirmingUndo = signal(false);
  /** So that a format that couldn't read the file can be corrected instead of chosen again. */
  protected readonly lastFormat = signal<ImportFormat | null>(null);

  protected readonly statusLabel = importStatusLabel;
  protected readonly dateTime = (timestamp: string) => formatDateTime(timestamp);
  protected readonly transactions = (number: number) => count(number, 'transaction');

  protected cancel(): void {
    void this.#change((params) => this.#runtime.api.POST('/api/admin/imports/{id}/cancel', { params }));
  }

  protected commit(skip: number[]): void {
    void this.#change((params) => this.#runtime.api.POST('/api/admin/imports/{id}/commit', { params, body: { skip } }));
  }

  protected async undo(): Promise<void> {
    await this.#change((params) => this.#runtime.api.POST('/api/admin/imports/{id}/rollback', { params }));
    this.confirmingUndo.set(false);
  }

  protected async chooseFormat(format: ImportFormat): Promise<void> {
    this.lastFormat.set(format);
    const accepted = await this.#change((params) => this.#runtime.api.PUT('/api/admin/imports/{id}/format', { params, body: format }));
    if (accepted) this.changingFormat.set(false);
  }

  /** Sends a change, then shows the import as it is now, whether or not the change was accepted. */
  async #change(send: (params: { path: { id: number } }) => Promise<{ error?: unknown; response: Response }>): Promise<boolean> {
    this.busy.set(true);
    this.problems.set([]);
    let accepted = false;
    try {
      const { error, response } = await send({ path: { id: Number(this.id()) } });
      accepted = response.ok;
      const reasons = problemMessages(error);
      if (!accepted) this.problems.set(reasons.length > 0 ? reasons : ["We couldn't change the import. Please try again."]);
    } catch {
      this.problems.set(["We couldn't change the import. Please try again."]);
    }
    await this.#import.refresh();
    this.busy.set(false);
    return accepted;
  }
}

/** Follows one import: waiting, choosing a format, reviewing, and afterwards undoing it. */
@Component({
  selector: 'st-import-page',
  imports: [AdminOnly, ImportSteps],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card">
      <st-admin-only><ng-template><st-import-steps [id]="id()" /></ng-template></st-admin-only>
    </section>
  `,
})
export class ImportPage {
  readonly id = input.required<string>();
}
