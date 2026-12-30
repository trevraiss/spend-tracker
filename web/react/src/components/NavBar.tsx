// SPDX-License-Identifier: AGPL-3.0-only

import { NavLink } from 'react-router';
import { useAuthState, useServices } from '../services';

export function NavBar() {
  const { auth } = useServices();
  if (useAuthState().status !== 'signed-in') return null;
  return (
    <header className="navbar">
      <nav aria-label="Main">
        <NavLink to="/" end>
          Home
        </NavLink>
        <NavLink to="/accounts">Accounts</NavLink>
      </nav>
      <button type="button" onClick={() => void auth.signOut()}>
        Sign out
      </button>
    </header>
  );
}
