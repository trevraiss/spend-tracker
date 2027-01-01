// SPDX-License-Identifier: AGPL-3.0-only

import { importPollMilliseconds, isImportWorking } from '@spend-tracker/domain';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { loadPossibleDuplicates } from '@spend-tracker/api-client';
import { useServices } from './services';

export const accountsKey = ['accounts'];

/** The start of every import query's key, because changing one import can affect the others. */
export const importsKey = ['imports'];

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

/** The latest imports, newest first. */
export function useImports() {
  const { api } = useServices();
  return useQuery({
    queryKey: [...importsKey, 'list'],
    queryFn: async () => {
      const { data } = await api.GET('/api/admin/imports');
      if (!data) throw new Error('Could not load the imports');
      return data;
    },
  });
}

/** One import, or null if it doesn't exist. Keeps checking while its file is on its way or being read. */
export function useImport(id: number) {
  const { api } = useServices();
  return useQuery({
    queryKey: [...importsKey, id],
    queryFn: async () => {
      const { data, response } = await api.GET('/api/admin/imports/{id}', { params: { path: { id } } });
      if (response.status === 404) return null;
      if (!data) throw new Error('Could not load the import');
      return data;
    },
    refetchInterval: ({ state }) => (state.data && isImportWorking(state.data.status) ? importPollMilliseconds : false),
  });
}

/** The formats that accounts remember. */
export function useImportFormats() {
  const { api } = useServices();
  return useQuery({
    queryKey: [...importsKey, 'formats'],
    queryFn: async () => {
      const { data } = await api.GET('/api/admin/import-formats');
      if (!data) throw new Error('Could not load the formats');
      return data;
    },
  });
}

/** An import's transactions, a page at a time. Not kept after leaving, as reading the file again replaces them all. */
export function useImportTransactions(id: number) {
  const { api } = useServices();
  return useInfiniteQuery({
    queryKey: [...importsKey, id, 'transactions'],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const { data } = await api.GET('/api/admin/imports/{id}/transactions', { params: { path: { id }, query: { after: pageParam } } });
      if (!data) throw new Error('Could not load the transactions');
      return data;
    },
    getNextPageParam: (page) => page.at(-1)?.id,
    gcTime: 0,
  });
}

/** All of an import's possible duplicates, because each needs a decision. */
export function usePossibleDuplicates(id: number) {
  const { api } = useServices();
  return useQuery({
    queryKey: [...importsKey, id, 'possible-duplicates'],
    queryFn: () => loadPossibleDuplicates(api, id),
    gcTime: 0,
  });
}

/** Transactions, newest first and a page at a time, in one account or all of them. Not kept, as an import or an undo changes them. */
export function useTransactions(accountId: number | undefined) {
  const { api } = useServices();
  return useInfiniteQuery({
    queryKey: ['transactions', accountId ?? 'all'],
    initialPageParam: {} as { afterDate?: string; afterId?: number },
    queryFn: async ({ pageParam }) => {
      const query = { ...(accountId === undefined ? {} : { accountId }), ...pageParam };
      const { data } = await api.GET('/api/transactions', { params: { query } });
      if (!data) throw new Error('Could not load the transactions');
      return data;
    },
    getNextPageParam: ({ more, transactions }) => {
      const last = transactions.at(-1);
      return more && last ? { afterDate: last.date, afterId: last.id } : undefined;
    },
    gcTime: 0,
  });
}
