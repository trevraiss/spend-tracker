// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it, vi } from 'vitest';
import { createApiClient } from './index';

const recordingFetch = (status = 200, body: unknown = { id: 1, email: 'a@example.test', displayName: null, role: 'member' }) => {
  const requests: Request[] = [];
  const fetchFn = vi.fn(async (input: Request) => {
    requests.push(input);
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  });
  return { requests, fetchFn: fetchFn as unknown as typeof fetch };
};

describe('createApiClient', () => {
  it('sends the bearer token to the same origin without cookies', async () => {
    const { requests, fetchFn } = recordingFetch();
    const api = createApiClient({ origin: 'https://app.example/react/', getAccessToken: async () => 'tok', fetch: fetchFn });

    const { data } = await api.GET('/api/me');

    expect(data?.email).toBe('a@example.test');
    expect(requests[0]?.url).toBe('https://app.example/api/me');
    expect(requests[0]?.headers.get('Authorization')).toBe('Bearer tok');
    expect(requests[0]?.credentials).toBe('omit');
  });

  it('sends no Authorization header when signed out', async () => {
    const { requests, fetchFn } = recordingFetch();
    const api = createApiClient({ origin: 'https://app.example', getAccessToken: async () => undefined, fetch: fetchFn });

    await api.GET('/api/health');

    expect(requests[0]?.headers.has('Authorization')).toBe(false);
  });

  it('reports 401 responses', async () => {
    const { fetchFn } = recordingFetch(401, {});
    const onUnauthorized = vi.fn();
    const api = createApiClient({ origin: 'https://app.example', getAccessToken: async () => 'expired', onUnauthorized, fetch: fetchFn });

    await api.GET('/api/me');

    expect(onUnauthorized).toHaveBeenCalledOnce();
  });
});
