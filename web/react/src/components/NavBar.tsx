// SPDX-License-Identifier: AGPL-3.0-only

import { NavLink } from 'react-router';
import { useMe } from '../queries';
import { useAuthState, useServices } from '../services';

/** A component of its own, so the profile is only asked for once someone is signed in. */
function AdminLinks() {
  return useMe().data?.role === 'admin' && <NavLink to="/imports">Imports</NavLink>;
}

export function NavBar() {
  const { auth } = useServices();
  if (useAuthState().status !== 'signed-in') return null;
  return (
    <header className="navbar">
      <nav aria-label="Main">
        <NavLink to="/" end>
          Home
        </NavLink>
        <NavLink to="/transactions">Transactions</NavLink>
        <NavLink to="/accounts">Accounts</NavLink>
        <AdminLinks />
      </nav>
      <button type="button" onClick={() => void auth.signOut()}>
        Sign out
      </button>
    </header>
  );
}
