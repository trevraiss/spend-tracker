// SPDX-License-Identifier: AGPL-3.0-only
// Keep in step with web/angular/src/app/loading.spec.ts: both apps must behave the same.

import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Loading } from './components/Loading';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('loading', () => {
  it('explains a long wait', () => {
    vi.useFakeTimers();
    render(<Loading />);

    act(() => void vi.advanceTimersByTime(2_900));
    expect(screen.getByRole('status').textContent).toBe('Loading…');
    act(() => void vi.advanceTimersByTime(200));
    expect(screen.getByRole('status').textContent).toContain('The database may be waking up');
  });
});
