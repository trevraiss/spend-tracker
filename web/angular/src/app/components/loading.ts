// SPDX-License-Identifier: AGPL-3.0-only

import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { slowLoadMessage, slowLoadMilliseconds } from '@spend-tracker/domain';

/** Says that something is loading, and after a few seconds why it may be slow. */
@Component({
  selector: 'st-loading',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p role="status">{{ message() }}</p>`,
})
export class Loading {
  protected readonly message = signal('Loading…');

  constructor() {
    const timer = setTimeout(() => this.message.set(slowLoadMessage), slowLoadMilliseconds);
    inject(DestroyRef).onDestroy(() => clearTimeout(timer));
  }
}
