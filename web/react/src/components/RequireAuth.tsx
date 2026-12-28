// SPDX-License-Identifier: AGPL-3.0-only

import { Navigate, Outlet, useLocation } from 'react-router';
import { useAuthState } from '../services';

/** Sends signed-out users to the sign-in page, remembering where they were going. */
export function RequireAuth() {
  const state = useAuthState();
  const location = useLocation();
  if (state.status !== 'signed-in') {
    const returnPath = `${location.pathname}${location.search}`;
    return <Navigate to="/signin" replace state={{ returnPath }} />;
  }
  return <Outlet />;
}
