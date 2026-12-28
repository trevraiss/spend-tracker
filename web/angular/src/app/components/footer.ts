// SPDX-License-Identifier: AGPL-3.0-only

import { ChangeDetectionStrategy, Component } from '@angular/core';
import { buildInfo } from '@spend-tracker/app-config';
import { shortCommit } from '@spend-tracker/domain';

/** AGPL §13: every page links to the source of exactly this build (ADR-0015). */
@Component({
  selector: 'st-footer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'footer' },
  template: `
    <a [href]="build.sourceUrl" rel="noopener noreferrer">Source code</a>
    <span> · {{ build.licence }} · v{{ build.version }} ({{ commit }})</span>
  `,
})
export class Footer {
  protected readonly build = buildInfo;
  protected readonly commit = shortCommit(buildInfo.commit);
}
