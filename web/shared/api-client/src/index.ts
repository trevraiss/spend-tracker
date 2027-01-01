// SPDX-License-Identifier: AGPL-3.0-only

import createClient, { type Client, type Middleware } from 'openapi-fetch';
import type { components, paths } from './generated/schema';

export type ApiSchemas = components['schemas'];
export type ApiClient = Client<paths>;

export interface ApiClientOptions {
  /** Returns the current access token, or undefined when signed out. Called for every request. */
  readonly getAccessToken: () => Promise<string | undefined>;
  /** Called when the API answers 401, so the app can return to sign-in. */
  readonly onUnauthorized?: () => void;
  /**
   * The app's origin. The API is always same-origin (`/api/*` through CloudFront), and the token is only
   * ever attached to requests for this origin.
   */
  readonly origin: string;
  readonly fetch?: typeof fetch;
}

/** The typed client generated from api/openapi.json. Neither app writes API calls by hand (solution design §3.1). */
export function createApiClient(options: ApiClientOptions): ApiClient {
  const origin = new URL(options.origin).origin;
  const client = createClient<paths>({
    baseUrl: origin,
    credentials: 'omit',
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });

  const auth: Middleware = {
    async onRequest({ request }) {
      if (new URL(request.url).origin !== origin) {
        throw new Error('Refusing to send an API request to another origin.');
      }
      const token = await options.getAccessToken();
      if (token) request.headers.set('Authorization', `Bearer ${token}`);
      return request;
    },
    onResponse({ response }) {
      if (response.status === 401) options.onUnauthorized?.();
      return response;
    },
  };
  client.use(auth);
  return client;
}

export * from './uploads';
export * from './imports';
