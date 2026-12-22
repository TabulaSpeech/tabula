// Hides every AI part before the page paints (AI-POLICY §3d step 2). AI is off until the server says otherwise in this
// page load, and nothing saved on the device can change that, so this file reads no storage and no address. When the
// server allows a tool, js/caps.js writes <html data-ai-off="..."> again and the tool comes in.
// CSS in index.html hides [data-ai] and [data-ai-setup] by those words.
// The staged demo on a developer's own computer (assets/demo-boot.js) shows its saved sample tools at once.
// It must be a file, not an inline script: the security rule only runs scripts from this site (script-src 'self').
(function (root) {
  'use strict';
  var html = root.document.documentElement;
  var C = root.PolicyLogicParts && root.PolicyLogicParts.caps;
  if (!C || root.TabulaDemo) return;
  var none = C.gateFor(null);
  html.setAttribute('data-ai-off', C.offTokens(none, false).join(' '));
  html.setAttribute('data-ai-tools-off', C.toolOffTokens(none, null).join(' '));
})(typeof window !== 'undefined' ? window : globalThis);
