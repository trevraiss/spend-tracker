// SPDX-License-Identifier: AGPL-3.0-only

import type { ApiClient } from '@spend-tracker/api-client';
import type { AuthClient, AuthState } from '@spend-tracker/auth';
import type { QueryClient } from '@tanstack/react-query';
import { createContext, useContext, useSyncExternalStore } from 'react';

export interface AppServices {
  readonly auth: AuthClient;
  readonly api: ApiClient;
  readonly queryClient: QueryClient;
}

export const ServicesContext = createContext<AppServices | null>(null);

export function useServices(): AppServices {
  const services = useContext(ServicesContext);
  if (!services) throw new Error('useServices must be used inside <App>');
  return services;
}

/** The shared AuthClient's state as React state. */
export function useAuthState(): AuthState {
  const { auth } = useServices();
  return useSyncExternalStore(
    (onChange) => auth.subscribe(onChange),
    () => auth.state,
  );
}
