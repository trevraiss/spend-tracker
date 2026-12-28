// SPDX-License-Identifier: AGPL-3.0-only

import { Footer } from './Footer';

/** Shown when config.json can't be loaded or is invalid. Deliberately gives no details. */
export function StartupError() {
  return (
    <div className="layout">
      <main className="content">
        <h1>Spend Tracker can't start</h1>
        <p>The app's configuration couldn't be loaded. Try again shortly, or contact the person who runs this site.</p>
      </main>
      <Footer />
    </div>
  );
}
