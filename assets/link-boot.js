// Both apps (Debate and Speech Events): a one-time link to assigned rounds (#/meet/<meet id>/link/<token>) leaves the address here, in <head>,
// before anything draws or any request goes out (the profile request, a font, a script); only the demo sandbox
// (assets/demo-boot.js, which reads no link and sends nothing) runs before it. The link text is kept only in
// memory (TabulaLinkBoot.take() hands it over once); the app (js/assigned.js, events/js/assigned.js) reads it with
// core/assigned.js linkFromHash, and with the switch off only drops it. The address keeps #/meet/<meet id> for the link page.
(function () {
  'use strict';
  var hash = String(location.hash || '');
  var held = null;
  if (/^#\/meet\/[^/]*\/link\//.test(hash)) {
    held = hash;
    // A well-formed link (the meet id and the token as core/assigned.js linkFromHash reads them) keeps its meet address.
    var m = /^#\/meet\/([A-Za-z0-9_-]{4,64})\/link\/[A-Za-z0-9_-]{16,512}$/.exec(hash);
    try { history.replaceState(null, '', location.pathname + location.search + (m ? '#/meet/' + m[1] : '')); } catch (e) {}
  }
  window.TabulaLinkBoot = Object.freeze({ take: function () { var h = held; held = null; return h; } });
  addEventListener('pagehide', function () { held = null; }); // never outlives the page
})();
