// SPDX-License-Identifier: AGPL-3.0-only

import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, contentChild, TemplateRef } from '@angular/core';
import { injectCurrentUser } from '../core/current-user';
import { Loading } from './loading';

/**
 * Shows the <ng-template> inside it to admins only. The API enforces this; here it saves members from a page of errors.
 * A template, because Angular would create plain content, and load its data, even when it isn't shown.
 */
@Component({
  selector: 'st-admin-only',
  imports: [Loading, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (user.profile.error()) {
      <p role="alert" class="error">We couldn't load this page.</p>
    } @else if (!user.profile.hasValue()) {
      <st-loading />
    } @else if (user.isAdmin()) {
      <ng-container [ngTemplateOutlet]="content()" />
    } @else {
      <p>Only an admin can import files.</p>
    }
  `,
})
export class AdminOnly {
  protected readonly user = injectCurrentUser();
  protected readonly content = contentChild.required(TemplateRef);
}
