// SPDX-License-Identifier: AGPL-3.0-only

import { InMemoryWebStorage, UserManager, WebStorageStateStore, type User } from 'oidc-client-ts';
import { browserActivity, IdleTimer, type ActivitySource } from './idle-timer';
import { safeReturnPath } from './return-path';

export interface AuthClientOptions {
  readonly authority: string;
  readonly clientId: string;
  readonly logoutUrl: string;
  /** Absolute URL of the app's sign-in callback route, registered on the Cognito app client. */
  readonly redirectUri: string;
  /** Absolute URL to land on after Cognito signs the user out, registered on the Cognito app client. */
  readonly postLogoutRedirectUri: string;
  readonly sessionTimeoutMinutes: number;
}

export interface AuthUser {
  readonly subject: string;
  readonly email: string | undefined;
}

export type AuthState = { readonly status: 'signed-out' } | { readonly status: 'signed-in'; readonly user: AuthUser };

/** The parts of oidc-client-ts's UserManager we use, so tests can substitute a fake. */
export type UserManagerPort = Pick<
  UserManager,
  'signinRedirect' | 'signinRedirectCallback' | 'signoutRedirect' | 'getUser' | 'removeUser' | 'events'
>;

const signedOut: AuthState = { status: 'signed-out' };

/**
 * Framework-free sign-in for both frontends (ADR-0006): authorization code + PKCE against Cognito managed login.
 * Tokens live only in memory. A reload means signing in again, which Cognito's own session usually makes
 * instant. Only the short-lived PKCE/state record survives the redirect, in sessionStorage.
 */
export class AuthClient {
  readonly #options: AuthClientOptions;
  readonly #manager: UserManagerPort;
  readonly #idle: IdleTimer;
  readonly #listeners = new Set<(state: AuthState) => void>();
  #state: AuthState = signedOut;

  constructor(options: AuthClientOptions, deps: { userManager?: UserManagerPort; activity?: ActivitySource } = {}) {
    this.#options = options;
    this.#manager = deps.userManager ?? AuthClient.#createUserManager(options);
    this.#idle = new IdleTimer(options.sessionTimeoutMinutes * 60_000, () => void this.signOut(), deps.activity ?? browserActivity);
    this.#manager.events.addUserUnloaded(() => this.#setState(signedOut));
    this.#manager.events.addSilentRenewError(() => void this.#clearLocalSession());
  }

  get state(): AuthState {
    return this.#state;
  }

  subscribe(listener: (state: AuthState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Redirects to Cognito managed login. `returnPath` is where to go afterwards (validated again on return). */
  async signIn(returnPath = '/'): Promise<void> {
    await this.#manager.signinRedirect({ state: { returnPath: safeReturnPath(returnPath) } });
  }

  /** Completes sign-in on the callback route and returns the validated in-app path to navigate to. */
  async completeSignIn(url: string): Promise<string> {
    const user = await this.#manager.signinRedirectCallback(url);
    this.#setState({ status: 'signed-in', user: AuthClient.#toAuthUser(user) });
    this.#idle.start();
    const state = user.state as { returnPath?: unknown } | undefined;
    return safeReturnPath(state?.returnPath);
  }

  /** Forgets the tokens locally, then ends the Cognito session. */
  async signOut(): Promise<void> {
    await this.#clearLocalSession();
    await this.#manager.signoutRedirect({
      extraQueryParams: { client_id: this.#options.clientId, logout_uri: this.#options.postLogoutRedirectUri },
    });
  }

  /** The current access token, or undefined if signed out or expired. Never cache the result. */
  async getAccessToken(): Promise<string | undefined> {
    const user = await this.#manager.getUser();
    if (!user || user.expired !== false) return undefined;
    return user.access_token;
  }

  async #clearLocalSession(): Promise<void> {
    this.#idle.stop();
    await this.#manager.removeUser();
    this.#setState(signedOut);
  }

  #setState(state: AuthState): void {
    this.#state = state;
    for (const listener of this.#listeners) listener(state);
  }

  static #toAuthUser(user: User): AuthUser {
    return { subject: user.profile.sub, email: typeof user.profile.email === 'string' ? user.profile.email : undefined };
  }

  static #createUserManager(options: AuthClientOptions): UserManager {
    return new UserManager({
      authority: options.authority,
      client_id: options.clientId,
      redirect_uri: options.redirectUri,
      post_logout_redirect_uri: options.postLogoutRedirectUri,
      response_type: 'code',
      scope: 'openid email',
      // Tokens in memory only (ADR-0006).
      userStore: new WebStorageStateStore({ store: new InMemoryWebStorage() }),
      // The PKCE verifier and state must survive the redirect; they're removed after the callback.
      // eslint-disable-next-line no-restricted-globals -- the one sanctioned use (see eslint.config.mjs)
      stateStore: new WebStorageStateStore({ store: sessionStorage, prefix: 'spend-tracker.oidc.' }),
      // Cognito's discovery document has no end_session_endpoint; its managed login logout endpoint is used instead.
      metadataSeed: { end_session_endpoint: options.logoutUrl },
      automaticSilentRenew: true,
      monitorSession: false,
      loadUserInfo: false,
      filterProtocolClaims: true,
    });
  }
}
