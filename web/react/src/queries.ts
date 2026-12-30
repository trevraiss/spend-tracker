// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import { useServices } from './services';

export const accountsKey = ['accounts'];

/** The signed-in user's profile and role. The API enforces the role; the app only uses it to decide what to show. */
export function useMe() {
  const { api } = useServices();
  return useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/me');
      if (error || !data) throw new Error('Could not load your profile');
      return data;
    },
  });
}

/** Every account, archived ones included. */
export function useAccounts() {
  const { api } = useServices();
  return useQuery({
    queryKey: accountsKey,
    queryFn: async () => {
      const { data } = await api.GET('/api/accounts');
      if (!data) throw new Error('Could not load the accounts');
      return data;
    },
  });
}
