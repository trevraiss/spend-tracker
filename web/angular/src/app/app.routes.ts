// SPDX-License-Identifier: AGPL-3.0-only

import type { Routes } from '@angular/router';
import { authGuard } from './core/auth.guard';
import { AuthCallbackPage } from './pages/auth-callback-page';
import { HomePage } from './pages/home-page';
import { NotFoundPage } from './pages/not-found-page';
import { SignInPage } from './pages/sign-in-page';

export const routes: Routes = [
  { path: 'signin', component: SignInPage },
  { path: 'auth/callback', component: AuthCallbackPage },
  { path: '', component: HomePage, canActivate: [authGuard], pathMatch: 'full' },
  { path: '**', component: NotFoundPage },
];
