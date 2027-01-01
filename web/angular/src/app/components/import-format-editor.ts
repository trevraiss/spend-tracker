// SPDX-License-Identifier: AGPL-3.0-only

import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, output, signal } from '@angular/core';
import type { ApiSchemas } from '@spend-tracker/api-client';
import {
  importAmountModes,
  importColumnName,
  importColumnOptions,
  importDateFormats,
  importDecimalSeparators,
  importDelimiters,
  importEncodings,
  importQuotes,
  importThousandsSeparators,
  readImportFormatForm,
  toggleDescriptionColumn,
  toImportFormatForm,
  type DetectedFormat,
  type ImportFormat,
  type ImportFormatErrors,
  type ImportFormatForm,
} from '@spend-tracker/domain';
import { accountsResource } from '../core/accounts';
import { importFormatsResource } from '../core/imports';

/** Shows the start of the file, and asks how to read it (FR-3.2, FR-3.3). The other buttons go inside it. */
@Component({
  selector: 'st-import-format-editor',
  imports: [NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-template #select let-name="name" let-label="label" let-options="options" let-none="none">
      <div class="field">
        <label [for]="name">{{ label }}</label>
        <select
          [id]="name" [attr.aria-describedby]="name + '-error'" [attr.aria-invalid]="!!error(name)" (change)="setText(name, $event)"
        >
          @if (none) {
            <option value="" [selected]="text(name) === ''">{{ none }}</option>
          }
          @for (o of options; track o.value) {
            <option [value]="o.value" [selected]="o.value === text(name)">{{ o.label }}</option>
          }
        </select>
        <span [id]="name + '-error'" class="error">{{ error(name) }}</span>
      </div>
    </ng-template>
    <ng-template #textBox let-name="name" let-label="label" let-mode="mode">
      <div class="field">
        <label [for]="name">{{ label }}</label>
        <input
          [id]="name" autocomplete="off" [attr.inputmode]="mode" [attr.aria-describedby]="name + '-error'"
          [value]="text(name)" [attr.aria-invalid]="!!error(name)" (input)="setText(name, $event)"
        />
        <span [id]="name + '-error'" class="error">{{ error(name) }}</span>
      </div>
    </ng-template>

    <form novalidate (submit)="submit($event)">
      @if (detected(); as found) {
        @if (found.sampleRows[0]; as firstRow) {
          <div class="table-scroll">
            <table class="sample">
              <caption>The start of the file</caption>
              <thead>
                <tr>
                  @for (cell of firstRow; track $index) {
                    <th scope="col">{{ columnName(found, $index) }}</th>
                  }
                </tr>
              </thead>
              <tbody>
                @for (row of found.sampleRows; track $index) {
                  <tr>
                    @for (cell of row; track $index) {
                      <td>{{ cell }}</td>
                    }
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      }
      @if (others().length > 0) {
        <div class="field">
          <label for="copyFrom">Use the format of another account (optional)</label>
          <select id="copyFrom" (change)="copyFrom($event)">
            <option value="">Don't use one</option>
            @for (f of others(); track f.accountId) {
              <option [value]="f.accountId">{{ accountName(f.accountId) }}</option>
            }
          </select>
        </div>
      }

      <h2>Columns</h2>
      <div class="fields">
        <ng-container [ngTemplateOutlet]="select" [ngTemplateOutletContext]="{ name: 'date', label: 'Date', options: columns(), none: 'Choose a column' }" />
        <ng-container [ngTemplateOutlet]="select" [ngTemplateOutletContext]="{ name: 'dateFormat', label: 'Dates are written like', options: dateFormats, none: 'Choose a date format' }" />
      </div>
      @if (detected()?.dayAndMonthUnclear) {
        <p class="notice">These dates could be day first or month first. Check the date format before you go on.</p>
      }
      <fieldset aria-describedby="description-error">
        <legend>Description</legend>
        @for (c of columns(); track c.value) {
          <label class="check">
            <input type="checkbox" [checked]="form().description.includes(c.value)" (change)="toggleDescription(c.value)" />
            {{ c.label }}
          </label>
        }
        <span class="muted">If you choose more than one, they're joined in the order you tick them.</span>
        <span id="description-error" class="error">{{ errors().description }}</span>
      </fieldset>
      <div class="fields">
        <ng-container [ngTemplateOutlet]="select" [ngTemplateOutletContext]="{ name: 'amountMode', label: 'Amounts are', options: amountModes }" />
        @if (form().amountMode === 'debit_credit') {
          <ng-container [ngTemplateOutlet]="select" [ngTemplateOutletContext]="{ name: 'debit', label: 'Money out', options: columns(), none: 'Choose a column' }" />
          <ng-container [ngTemplateOutlet]="select" [ngTemplateOutletContext]="{ name: 'credit', label: 'Money in', options: columns(), none: 'Choose a column' }" />
        } @else {
          <ng-container [ngTemplateOutlet]="select" [ngTemplateOutletContext]="{ name: 'amount', label: 'Amount', options: columns(), none: 'Choose a column' }" />
        }
        @if (form().amountMode === 'amount_indicator') {
          <ng-container [ngTemplateOutlet]="select" [ngTemplateOutletContext]="{ name: 'indicator', label: 'Column that says which way', options: columns(), none: 'Choose a column' }" />
          <ng-container [ngTemplateOutlet]="textBox" [ngTemplateOutletContext]="{ name: 'debitValue', label: 'Text for money out, such as D' }" />
          <ng-container [ngTemplateOutlet]="textBox" [ngTemplateOutletContext]="{ name: 'creditValue', label: 'Text for money in, such as C' }" />
        }
      </div>
      @if (form().amountMode === 'signed') {
        <label class="check">
          <input type="checkbox" [checked]="form().invert" (change)="set('invert', !form().invert)" />
          Spending has no minus sign in this file
        </label>
      }
      <div class="fields">
        <ng-container [ngTemplateOutlet]="select" [ngTemplateOutletContext]="{ name: 'balance', label: 'Balance (optional)', options: columns(), none: 'None' }" />
        <ng-container [ngTemplateOutlet]="select" [ngTemplateOutletContext]="{ name: 'currency', label: 'Currency (optional)', options: columns(), none: 'None' }" />
        <ng-container [ngTemplateOutlet]="select" [ngTemplateOutletContext]="{ name: 'reference', label: 'Bank reference (optional)', options: columns(), none: 'None' }" />
      </div>

      <h2>File details</h2>
      <label class="check">
        <input type="checkbox" [checked]="form().hasHeader" (change)="set('hasHeader', !form().hasHeader)" />
        The first line holds column names
      </label>
      <div class="fields">
        <ng-container [ngTemplateOutlet]="textBox" [ngTemplateOutletContext]="{ name: 'skipLines', label: 'Lines to skip at the start', mode: 'numeric' }" />
        <ng-container [ngTemplateOutlet]="select" [ngTemplateOutletContext]="{ name: 'delimiter', label: 'Columns are separated by', options: delimiters }" />
        <ng-container [ngTemplateOutlet]="select" [ngTemplateOutletContext]="{ name: 'decimalSeparator', label: 'Decimal separator', options: decimalSeparators }" />
        <ng-container [ngTemplateOutlet]="select" [ngTemplateOutletContext]="{ name: 'thousandsSeparator', label: 'Thousands separator', options: thousandsSeparators }" />
        <ng-container [ngTemplateOutlet]="select" [ngTemplateOutletContext]="{ name: 'encoding', label: 'Text encoding', options: encodings }" />
        <ng-container [ngTemplateOutlet]="select" [ngTemplateOutletContext]="{ name: 'quote', label: 'Text is quoted with', options: quotes }" />
      </div>

      @if (hasErrors()) {
        <p role="alert" class="error">Please fix the problems above.</p>
      }
      <div class="actions">
        <button type="submit" class="primary" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Read the file' }}</button>
        <ng-content />
      </div>
    </form>
  `,
})
export class ImportFormatEditor {
  readonly account = input.required<ApiSchemas['AccountResponse']>();
  /** What to start from. Null starts from the suggestion. */
  readonly format = input.required<ImportFormat | null>();
  readonly detected = input.required<DetectedFormat | null>();
  readonly busy = input.required<boolean>();
  readonly choose = output<ImportFormat>();

  protected readonly amountModes = importAmountModes;
  protected readonly dateFormats = importDateFormats;
  protected readonly delimiters = importDelimiters;
  protected readonly decimalSeparators = importDecimalSeparators;
  protected readonly thousandsSeparators = importThousandsSeparators;
  protected readonly encodings = importEncodings;
  protected readonly quotes = importQuotes;
  protected readonly columnName = importColumnName;

  readonly #accounts = accountsResource();
  readonly #formats = importFormatsResource();
  protected readonly others = computed(() =>
    this.#formats.hasValue() ? this.#formats.value().filter((f) => f.accountId !== this.account().id) : [],
  );
  protected readonly form = linkedSignal(() => toImportFormatForm(this.format(), this.detected()));
  protected readonly errors = signal<ImportFormatErrors>({});
  protected readonly hasErrors = computed(() => Object.keys(this.errors()).length > 0);
  protected readonly columns = computed(() => importColumnOptions(this.form(), this.detected()));

  protected accountName(id: number): string | undefined {
    return this.#accounts.hasValue() ? this.#accounts.value().find((a) => a.id === id)?.name : undefined;
  }

  // Template contexts aren't typed, so these take any field of the form.
  protected text(field: keyof ImportFormatForm): string {
    return String(this.form()[field]);
  }

  protected error(field: keyof ImportFormatForm): string | undefined {
    return this.errors()[field];
  }

  protected setText(field: keyof ImportFormatForm, event: Event): void {
    this.set(field, (event.target as HTMLInputElement | HTMLSelectElement).value);
  }

  protected set(field: keyof ImportFormatForm, value: string | boolean): void {
    this.form.update((form) => ({ ...form, [field]: value }));
  }

  protected toggleDescription(column: string): void {
    this.form.update((form) => toggleDescriptionColumn(form, column));
  }

  protected copyFrom(event: Event): void {
    const copied = this.others().find((f) => String(f.accountId) === (event.target as HTMLSelectElement).value);
    if (!copied) return;
    this.form.set(toImportFormatForm(copied.format, this.detected()));
    this.errors.set({});
  }

  protected submit(event: Event): void {
    event.preventDefault();
    const result = readImportFormatForm(this.form());
    this.errors.set(result.ok ? {} : result.errors);
    if (result.ok) this.choose.emit(result.format);
  }
}
