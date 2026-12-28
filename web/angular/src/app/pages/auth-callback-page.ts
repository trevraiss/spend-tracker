// SPDX-License-Identifier: AGPL-3.0-only

import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, type OnInit, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AppRuntime } from '../core/app-runtime';

/** Completes the authorization-code exchange, then goes to the (validated) page the user started from. */
@Component({
  selector: 'st-auth-callback-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (failed()) {
      <section class="card narrow">
        <h1>Sign-in didn't complete</h1>
        <p role="alert"><a routerLink="/signin">Try signing in again</a>.</p>
      </section>
    } @else {
      <p class="card narrow">Signing you in…</p>
    }
  `,
})
export class AuthCallbackPage implements OnInit {
  readonly #runtime = inject(AppRuntime);
  readonly #router = inject(Router);
  readonly #document = inject(DOCUMENT);
  protected readonly failed = signal(false);

  ngOnInit(): void {
    this.#runtime.auth.completeSignIn(this.#document.location.href).then(
      (returnPath) => this.#router.navigateByUrl(returnPath, { replaceUrl: true }),
      () => this.failed.set(true),
    );
  }
}
