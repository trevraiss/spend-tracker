// SPDX-License-Identifier: AGPL-3.0-only

import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { AppRuntime } from './core/app-runtime';
import { Footer } from './components/footer';
import { NavBar } from './components/nav-bar';

@Component({
  selector: 'st-root',
  imports: [RouterOutlet, Footer, NavBar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="layout">
      <st-nav-bar />
      <main class="content">
        @if (runtime.startupFailed()) {
          <h1>Spend Tracker can't start</h1>
          <p>The app's configuration couldn't be loaded. Try again shortly, or contact the person who runs this site.</p>
        } @else {
          <router-outlet />
        }
      </main>
      <st-footer />
    </div>
  `,
})
export class App {
  protected readonly runtime = inject(AppRuntime);
}
