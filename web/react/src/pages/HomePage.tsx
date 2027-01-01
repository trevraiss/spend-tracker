// SPDX-License-Identifier: AGPL-3.0-only

import { Loading } from '../components/Loading';
import { useMe } from '../queries';

export function HomePage() {
  const me = useMe();

  return (
    <section className="card">
      <h1>Spend Tracker</h1>
      {me.isPending && <Loading />}
      {me.isError && <p role="alert" className="error">We couldn't load your profile.</p>}
      {me.data && (
        <p>
          Signed in as <strong>{me.data.displayName ?? me.data.email}</strong> ({me.data.role}).
        </p>
      )}
    </section>
  );
}
