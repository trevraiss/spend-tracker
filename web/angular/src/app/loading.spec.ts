// SPDX-License-Identifier: AGPL-3.0-only
// Keep in step with web/react/src/loading.test.tsx: both apps must behave the same.

import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Loading } from './components/loading';

afterEach(() => {
  vi.useRealTimers();
});

describe('loading', () => {
  it('explains a long wait', () => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const fixture = TestBed.createComponent(Loading);
    const text = () => {
      fixture.detectChanges();
      return (fixture.nativeElement as HTMLElement).querySelector('[role=status]')?.textContent;
    };

    vi.advanceTimersByTime(2_900);
    expect(text()).toBe('Loading…');
    vi.advanceTimersByTime(200);
    expect(text()).toContain('The database may be waking up');
  });
});
