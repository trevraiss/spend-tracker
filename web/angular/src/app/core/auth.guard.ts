// SPDX-License-Identifier: AGPL-3.0-only

import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { AppRuntime } from './app-runtime';

/** Sends signed-out users to the sign-in page, remembering where they were going. */
export const authGuard: CanActivateFn = (_route, state) => {
  const runtime = inject(AppRuntime);
  if (runtime.authState().status === 'signed-in') return true;
  return inject(Router).createUrlTree(['/signin'], { queryParams: { returnPath: state.url } });
};
