// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useServices } from '../services';

/** Completes the authorization-code exchange, then goes to the (validated) page the user started from. */
export function AuthCallbackPage() {
  const { auth } = useServices();
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    // StrictMode runs effects twice in development; the code can only be exchanged once.
    if (started.current) return;
    started.current = true;
    auth.completeSignIn(window.location.href).then(
      (returnPath) => navigate(returnPath, { replace: true }),
      () => setFailed(true),
    );
  }, [auth, navigate]);

  if (failed) {
    return (
      <section className="card narrow">
        <h1>Sign-in didn't complete</h1>
        <p role="alert">
          <Link to="/signin">Try signing in again</Link>.
        </p>
      </section>
    );
  }
  return <p className="card narrow">Signing you in…</p>;
}
