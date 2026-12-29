// SPDX-License-Identifier: AGPL-3.0-only
// Loads deploy/aws-setup.yaml as plain data, with CloudFormation short-form tags in their long form
// (as cfn-lint and cfn-guard read them).

import { readFileSync } from 'node:fs';
import { parse, type CollectionTag, type ScalarTag } from 'yaml';

const intrinsics = ['Ref', 'Sub', 'If', 'Equals', 'Not', 'GetAtt', 'Join', 'Select', 'Split', 'And', 'Or', 'Condition'];
const tags = intrinsics.flatMap((name): (ScalarTag | CollectionTag)[] => {
  const key = name === 'Ref' || name === 'Condition' ? name : `Fn::${name}`;
  const resolve = (value: unknown) => ({ [key]: value });
  return [
    { tag: `!${name}`, resolve },
    { tag: `!${name}`, collection: 'seq', resolve: (seq: { toJSON(): unknown }) => resolve(seq.toJSON()) },
    { tag: `!${name}`, collection: 'map', resolve: (map: { toJSON(): unknown }) => resolve(map.toJSON()) },
  ];
});

export const setupTemplateUrl = new URL('../../../deploy/aws-setup.yaml', import.meta.url);

export function loadSetupTemplate(): unknown {
  return parse(readFileSync(setupTemplateUrl, 'utf8'), { customTags: tags });
}
