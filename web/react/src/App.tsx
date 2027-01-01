// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { createBrowserRouter, Outlet, RouterProvider } from 'react-router';
import { Footer } from './components/Footer';
import { NavBar } from './components/NavBar';
import { RequireAuth } from './components/RequireAuth';
import { AccountFormPage } from './pages/AccountFormPage';
import { AccountsPage } from './pages/AccountsPage';
import { AuthCallbackPage } from './pages/AuthCallbackPage';
import { HomePage } from './pages/HomePage';
import { ImportPage } from './pages/ImportPage';
import { ImportsPage } from './pages/ImportsPage';
import { NewImportPage } from './pages/NewImportPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { SignInPage } from './pages/SignInPage';
import { TransactionsPage } from './pages/TransactionsPage';
import { ServicesContext, type AppServices } from './services';

function Layout() {
  return (
    <div className="layout">
      <NavBar />
      <main className="content">
        <Outlet />
      </main>
      <Footer />
    </div>
  );
}

export const routes = [
  {
    element: <Layout />,
    children: [
      { path: '/signin', element: <SignInPage /> },
      { path: '/auth/callback', element: <AuthCallbackPage /> },
      {
        element: <RequireAuth />,
        children: [
          { index: true, element: <HomePage /> },
          { path: '/transactions', element: <TransactionsPage /> },
          { path: '/accounts', element: <AccountsPage /> },
          { path: '/accounts/new', element: <AccountFormPage /> },
          { path: '/accounts/:id/edit', element: <AccountFormPage /> },
          { path: '/imports', element: <ImportsPage /> },
          { path: '/imports/new', element: <NewImportPage /> },
          { path: '/imports/:id', element: <ImportPage /> },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

/** Every context the routes need. Tests render through this too, so the two can't drift apart. */
export function AppProviders({ services, children }: { services: AppServices; children: ReactNode }) {
  return (
    <ServicesContext value={services}>
      <QueryClientProvider client={services.queryClient}>{children}</QueryClientProvider>
    </ServicesContext>
  );
}

export function App({ services }: { services: AppServices }) {
  const [router] = useState(() => createBrowserRouter(routes, { basename: import.meta.env.BASE_URL.replace(/\/$/, '') }));
  return (
    <AppProviders services={services}>
      <RouterProvider router={router} />
    </AppProviders>
  );
}
