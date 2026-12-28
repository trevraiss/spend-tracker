// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import { useServices } from '../services';

export function HomePage() {
  const { api, auth } = useServices();
  const me = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/me');
      if (error || !data) throw new Error('Could not load your profile');
      return data;
    },
  });

  return (
    <section className="card">
      <header className="row">
        <h1>Spend Tracker</h1>
        <button type="button" onClick={() => void auth.signOut()}>
          Sign out
        </button>
      </header>
      {me.isPending && <p>Loading…</p>}
      {me.isError && <p role="alert" className="error">We couldn't load your profile.</p>}
      {me.data && (
        <p>
          Signed in as <strong>{me.data.displayName ?? me.data.email}</strong> ({me.data.role}).
        </p>
      )}
    </section>
  );
}
