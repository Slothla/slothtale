/* Mizuki script sandbox v0.28.4. No third-party code. See v026-sandbox-security.md.
 * A trusted HTTP seed with Connection-Allowlist: () creates the opaque srcdoc.
 * Native network and CPU isolation are verified before untrusted code is sent.
 * CSP and JS API shims alone are NOT treated as an outbound network boundary.
 */
(function (root, factory) {
  'use strict';
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MizukiSandboxV026 = api;
})(typeof globalThis === 'object' ? globalThis : this, function (root) {
  'use strict';
/* Native, independently implemented v0.28 shared-realm data contract. No third-party code. */
