// SPDX-License-Identifier: AGPL-3.0-only

import type { Routes } from '@angular/router';
import { authGuard } from './core/auth.guard';
import { AccountFormPage } from './pages/account-form-page';
import { AccountsPage } from './pages/accounts-page';
import { AuthCallbackPage } from './pages/auth-callback-page';
import { HomePage } from './pages/home-page';
import { ImportPage } from './pages/import-page';
import { ImportsPage } from './pages/imports-page';
import { NewImportPage } from './pages/new-import-page';
import { NotFoundPage } from './pages/not-found-page';
import { SignInPage } from './pages/sign-in-page';
import { TransactionsPage } from './pages/transactions-page';

export const routes: Routes = [
  { path: 'signin', component: SignInPage },
  { path: 'auth/callback', component: AuthCallbackPage },
  { path: '', component: HomePage, canActivate: [authGuard], pathMatch: 'full' },
  { path: 'transactions', component: TransactionsPage, canActivate: [authGuard] },
  { path: 'accounts', component: AccountsPage, canActivate: [authGuard] },
  { path: 'accounts/new', component: AccountFormPage, canActivate: [authGuard] },
  { path: 'accounts/:id/edit', component: AccountFormPage, canActivate: [authGuard] },
  { path: 'imports', component: ImportsPage, canActivate: [authGuard] },
  { path: 'imports/new', component: NewImportPage, canActivate: [authGuard] },
  { path: 'imports/:id', component: ImportPage, canActivate: [authGuard] },
  { path: '**', component: NotFoundPage },
];
