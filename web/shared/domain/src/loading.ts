// SPDX-License-Identifier: AGPL-3.0-only

/** How long something loads before the apps explain the wait. Most answers arrive sooner when the database is awake. */
export const slowLoadMilliseconds = 3_000;

/** The database pauses when nobody uses it, and the first request after that waits for it to wake. */
export const slowLoadMessage = 'Still loading. The database may be waking up, which can take up to a minute.';
