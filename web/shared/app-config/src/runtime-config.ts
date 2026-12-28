// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Environment-specific settings, fetched from `config.json` next to the app at start-up (solution design §3.1).
 * The deploy job writes that file; bundles contain none of these values, so one bundle runs in dev and prod.
 * The API is always same-origin (`/api/*` through CloudFront), so there's no API URL here.
 */
export interface RuntimeConfig {
  readonly auth: {
    /** Cognito user pool issuer, e.g. https://cognito-idp.ap-southeast-2.amazonaws.com/ap-southeast-2_AbC123 */
    readonly authority: string;
    readonly clientId: string;
    /** Cognito managed login logout endpoint (Cognito's discovery document doesn't advertise one). */
    readonly logoutUrl: string;
  };
  /** Sign out after this many minutes without activity (FR-1.4). */
  readonly sessionTimeoutMinutes: number;
}

export class RuntimeConfigError extends Error {
  override readonly name = 'RuntimeConfigError';
}

const httpsUrl = (value: unknown, field: string): string => {
  if (typeof value !== 'string') throw new RuntimeConfigError(`${field} must be a string`);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new RuntimeConfigError(`${field} must be an absolute URL`);
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
    throw new RuntimeConfigError(`${field} must be an https URL without credentials or fragment`);
  }
  return value.replace(/\/$/, '');
};

const exactKeys = (value: unknown, keys: readonly string[], field: string): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RuntimeConfigError(`${field} must be an object`);
  }
  const record = value as Record<string, unknown>;
  const unknownKeys = Object.keys(record).filter((k) => !keys.includes(k));
  if (unknownKeys.length > 0) throw new RuntimeConfigError(`${field} has unknown keys: ${unknownKeys.join(', ')}`);
  for (const key of keys) {
    if (!(key in record)) throw new RuntimeConfigError(`${field}.${key} is required`);
  }
  return record;
};

/** Validates strictly: unknown keys, non-https URLs and out-of-range values are rejected, never defaulted. */
export function parseRuntimeConfig(json: unknown): RuntimeConfig {
  const root = exactKeys(json, ['auth', 'sessionTimeoutMinutes'], 'config');
  const auth = exactKeys(root['auth'], ['authority', 'clientId', 'logoutUrl'], 'config.auth');

  const clientId = auth['clientId'];
  if (typeof clientId !== 'string' || !/^[A-Za-z0-9]{1,128}$/.test(clientId)) {
    throw new RuntimeConfigError('config.auth.clientId must be 1-128 letters or digits');
  }

  const timeout = root['sessionTimeoutMinutes'];
  if (typeof timeout !== 'number' || !Number.isInteger(timeout) || timeout < 5 || timeout > 1440) {
    throw new RuntimeConfigError('config.sessionTimeoutMinutes must be a whole number from 5 to 1440');
  }

  return {
    auth: {
      authority: httpsUrl(auth['authority'], 'config.auth.authority'),
      clientId,
      logoutUrl: httpsUrl(auth['logoutUrl'], 'config.auth.logoutUrl'),
    },
    sessionTimeoutMinutes: timeout,
  };
}

/** Fetches and validates `config.json` relative to the app's base URL. Never cached by the browser. */
export async function loadRuntimeConfig(baseUrl: string, fetchFn: typeof fetch = fetch): Promise<RuntimeConfig> {
  const response = await fetchFn(new URL('config.json', baseUrl), { cache: 'no-store', credentials: 'omit' });
  if (!response.ok) throw new RuntimeConfigError(`config.json returned HTTP ${response.status}`);
  return parseRuntimeConfig(await response.json());
}
