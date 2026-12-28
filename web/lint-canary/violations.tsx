// SPDX-License-Identifier: AGPL-3.0-only
// Deliberate security-rule violations, one per line marker. NOT part of any app or build.
// scripts/lint-canary.mjs checks that ESLint reports every one of them.

declare const sanitizer: { bypassSecurityTrustHtml(value: string): unknown };
declare const element: HTMLElement;

export function violations(userInput: string): unknown[] {
  return [
    eval(userInput), // canary:eval
    new Function(userInput), // canary:function
    <div dangerouslySetInnerHTML={{ __html: userInput }} />, // canary:dangerously-set
    sanitizer.bypassSecurityTrustHtml(userInput), // canary:bypass
    (element.innerHTML = userInput), // canary:inner-html
    element.insertAdjacentHTML('beforeend', userInput), // canary:adjacent-html
    document.write(userInput), // canary:document-write
    localStorage.setItem('token', userInput), // canary:local-storage
    window.sessionStorage.setItem('token', userInput), // canary:window-storage
  ];
}
