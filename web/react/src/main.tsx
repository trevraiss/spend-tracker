// SPDX-License-Identifier: AGPL-3.0-only

import '@spend-tracker/design-tokens/tokens.css';
import './styles.css';

import { createApiClient } from '@spend-tracker/api-client';
import { loadRuntimeConfig } from '@spend-tracker/app-config';
import { AuthClient } from '@spend-tracker/auth';
import { QueryClient } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { StartupError } from './components/StartupError';
import { type AppServices } from './services';

const root = createRoot(document.getElementById('root')!);
const appBase = new URL(import.meta.env.BASE_URL, window.location.origin).toString();

try {
  const config = await loadRuntimeConfig(appBase);
  const auth = new AuthClient({
    ...config.auth,
    redirectUri: new URL('auth/callback', appBase).toString(),
    postLogoutRedirectUri: new URL('signin', appBase).toString(),
    sessionTimeoutMinutes: config.sessionTimeoutMinutes,
  });
  const services: AppServices = {
    auth,
    api: createApiClient({
      origin: window.location.origin,
      getAccessToken: () => auth.getAccessToken(),
      onUnauthorized: () => void auth.signOut(),
    }),
    queryClient: new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 30_000 } } }),
  };
  root.render(
    <StrictMode>
      <App services={services} />
    </StrictMode>,
  );
} catch (error) {
  console.error('Start-up failed', error);
  root.render(<StartupError />);
}
