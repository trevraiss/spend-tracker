// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { createBrowserRouter, Outlet, RouterProvider } from 'react-router';
import { Footer } from './components/Footer';
import { RequireAuth } from './components/RequireAuth';
import { AuthCallbackPage } from './pages/AuthCallbackPage';
import { HomePage } from './pages/HomePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { SignInPage } from './pages/SignInPage';
import { ServicesContext, type AppServices } from './services';

function Layout() {
  return (
    <div className="layout">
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
        children: [{ index: true, element: <HomePage /> }],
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
