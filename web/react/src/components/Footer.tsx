// SPDX-License-Identifier: AGPL-3.0-only

import { buildInfo } from '@spend-tracker/app-config';
import { shortCommit } from '@spend-tracker/domain';

/** AGPL §13: every page links to the source of exactly this build (ADR-0015). */
export function Footer() {
  return (
    <footer className="footer">
      <a href={buildInfo.sourceUrl} rel="noopener noreferrer">
        Source code
      </a>
      <span>
        {' '}
        · {buildInfo.licence} · v{buildInfo.version} ({shortCommit(buildInfo.commit)})
      </span>
    </footer>
  );
}
