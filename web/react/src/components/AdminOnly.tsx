// SPDX-License-Identifier: AGPL-3.0-only

import type { ReactNode } from 'react';
import { useMe } from '../queries';
import { Loading } from './Loading';

/** Shows its content to admins only. The API enforces this; here it saves members from a page of errors. */
export function AdminOnly({ children }: { children: ReactNode }) {
  const me = useMe();
  if (me.isPending) return <Loading />;
  if (me.isError) return <p role="alert" className="error">We couldn't load this page.</p>;
  return me.data.role === 'admin' ? children : <p>Only an admin can import files.</p>;
}
