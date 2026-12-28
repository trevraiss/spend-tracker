// SPDX-License-Identifier: AGPL-3.0-only

import {
  type ApplicationConfig,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
  provideZonelessChangeDetection,
} from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { routes } from './app.routes';
import { AppRuntime } from './core/app-runtime';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZonelessChangeDetection(),
    provideRouter(routes, withComponentInputBinding()),
    // Load /angular/config.json and create the shared auth and API clients before the first route runs.
    provideAppInitializer(() => inject(AppRuntime).initialise()),
  ],
};
