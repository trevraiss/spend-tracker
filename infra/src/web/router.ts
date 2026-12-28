// SPDX-License-Identifier: AGPL-3.0-only
// CloudFront Function (viewer request) for the web paths (solution design §3.1):
// - "/" redirects to the default frontend; "/react" redirects to "/react/".
// - Paths inside a deployed app without a file extension are app routes, so they get that app's index.html.
// - Anything else outside a deployed app is a 404. /api/* never reaches this function (its own behaviour).
// The generated code targets the cloudfront-js-2.0 runtime: plain ES5-style JavaScript, no imports.

import type { Frontend } from '../config.ts';

export function routerFunctionCode(frontends: readonly Frontend[], defaultFrontend: Frontend): string {
  return `
var APPS = ${JSON.stringify(frontends)};
var DEFAULT_APP = ${JSON.stringify(defaultFrontend)};
var SECURITY_HEADERS = {
  'strict-transport-security': { value: 'max-age=63072000; includeSubDomains' },
  'x-content-type-options': { value: 'nosniff' },
  'cache-control': { value: 'no-store' }
};

function respond(statusCode, statusDescription, location) {
  var headers = {};
  for (var name in SECURITY_HEADERS) headers[name] = SECURITY_HEADERS[name];
  if (location) headers['location'] = { value: location };
  return { statusCode: statusCode, statusDescription: statusDescription, headers: headers };
}

function handler(event) {
  var request = event.request;
  var uri = request.uri;
  if (uri === '/' || uri === '') return respond(302, 'Found', '/' + DEFAULT_APP + '/');

  var match = /^\\/([a-z]+)(\\/.*)?$/.exec(uri);
  if (!match || APPS.indexOf(match[1]) === -1) return respond(404, 'Not Found');

  var app = match[1];
  var rest = match[2];
  if (rest === undefined) return respond(301, 'Moved Permanently', '/' + app + '/');

  var lastSegment = rest.substring(rest.lastIndexOf('/') + 1);
  if (lastSegment.indexOf('.') === -1) request.uri = '/' + app + '/index.html';
  return request;
}
`.trim();
}
