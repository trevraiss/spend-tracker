// SPDX-License-Identifier: AGPL-3.0-only

import { DOCUMENT } from '@angular/common';
import { Injectable, inject, signal } from '@angular/core';
import { createApiClient, type ApiClient } from '@spend-tracker/api-client';
import { loadRuntimeConfig } from '@spend-tracker/app-config';
import { AuthClient, type AuthState } from '@spend-tracker/auth';

/**
 * Holds the shared, framework-free clients and exposes auth state as a signal.
 * The React app does the same in main.tsx with a context and useSyncExternalStore.
 */
@Injectable({ providedIn: 'root' })
export class AppRuntime {
  readonly #document = inject(DOCUMENT);
  readonly #authState = signal<AuthState>({ status: 'signed-out' });
  readonly #startupFailed = signal(false);
  #auth: AuthClient | undefined;
  #api: ApiClient | undefined;

  readonly authState = this.#authState.asReadonly();
  readonly startupFailed = this.#startupFailed.asReadonly();

  get auth(): AuthClient {
    if (!this.#auth) throw new Error('AppRuntime is not initialised');
    return this.#auth;
  }

  get api(): ApiClient {
    if (!this.#api) throw new Error('AppRuntime is not initialised');
    return this.#api;
  }

  async initialise(): Promise<void> {
    const appBase = this.#document.baseURI;
    const origin = new URL(appBase).origin;
    try {
      const config = await loadRuntimeConfig(appBase);
      const auth = new AuthClient({
        ...config.auth,
        redirectUri: new URL('auth/callback', appBase).toString(),
        postLogoutRedirectUri: new URL('signin', appBase).toString(),
        sessionTimeoutMinutes: config.sessionTimeoutMinutes,
      });
      auth.subscribe((state) => this.#authState.set(state));
      this.#auth = auth;
      this.#api = createApiClient({
        origin,
        getAccessToken: () => auth.getAccessToken(),
        onUnauthorized: () => void auth.signOut(),
      });
    } catch (error) {
      console.error('Start-up failed', error);
      this.#startupFailed.set(true);
    }
  }

  /** For tests: use the given clients instead of loading config.json. */
  useForTesting(auth: AuthClient, api: ApiClient): void {
    this.#auth = auth;
    this.#api = api;
    this.#authState.set(auth.state);
    auth.subscribe((state) => this.#authState.set(state));
  }
}
