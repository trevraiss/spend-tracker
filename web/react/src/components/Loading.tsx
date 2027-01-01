// SPDX-License-Identifier: AGPL-3.0-only

import { slowLoadMessage, slowLoadMilliseconds } from '@spend-tracker/domain';
import { useEffect, useState } from 'react';

/** Says that something is loading, and after a few seconds why it may be slow. */
export function Loading() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), slowLoadMilliseconds);
    return () => clearTimeout(timer);
  }, []);
  return <p role="status">{slow ? slowLoadMessage : 'Loading…'}</p>;
}
