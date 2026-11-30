// Navigation only. Account pages enforce their own permissions. This module never
// reads a round, changes its payer, sends feedback, or stores account information.
import { escapeHtml as esc } from '../../core/sheets.js';
import { icon } from './icons.js';
import { parseRoute } from './routes.js';
import { SCHOOL_ACCOUNT_ON } from './account-flags.js';

export function sitesFor(href) {
  let url;
  try { url = new URL(href); } catch { return null; }
  // Unknown previews and local development must never open production accounts.
  const domain = url.hostname === 'events.tabulaspeech.com' ? 'tabulaspeech.com' : 'tabulaspeech.dev';
  return { apex: 'https://' + domain, home: 'https://my.' + domain,
    debate: 'https://debate.' + domain, events: 'https://events.' + domain };
}

// Only the current Events origin and a known screen can become a sign-in return.
// Only known sample and AI-off modes survive; arbitrary queries can hold credentials.
export function signinFor(href) {
  const sites = sitesFor(href);
  if (!sites) return '';
  const url = new URL(href);
  const back = new URL(sites.events + '/');
  if (url.origin === sites.events && !url.username && !url.password && ['/', '/index.html'].includes(url.pathname)) {
    if (url.searchParams.get('demo') === 'events') back.searchParams.set('demo', 'events');
    if (url.searchParams.get('ai') === 'off') back.searchParams.set('ai', 'off');
    const route = parseRoute(url.hash);
    // A hash with a query (an old practice link held ids there) never travels into the return address.
    if (!url.hash.includes('?') && (route.screen !== 'rooms' || ['', '#', '#/', '#rooms'].includes(url.hash))) back.hash = url.hash;
  }
  return sites.apex + '/signin/?return=' + encodeURIComponent(back.href);
}

function link(label, href, extra = '') {
  return `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer"${extra}>${esc(label)}<span class="sr-only"> (opens a new tab)</span></a>`;
}

// With school accounts off there is no account menu at all: no sign-in, no account pages, and Help sits in Apps.
// accountOn is a test seam; the page always uses SCHOOL_ACCOUNT_ON.
export function navigationHtml(href, { accountOn = SCHOOL_ACCOUNT_ON } = {}) {
  const sites = sitesFor(href);
  if (!sites) return '';
  const demo = new URL(href).searchParams.get('demo');
  const sample = demo !== null && !['off', '0', 'false'].includes(demo.trim().toLowerCase());
  const apps = `<details class="account-nav-menu fold" id="apps-menu">
    <summary class="fold-row"><span class="sr-only">Apps</span>${icon('apps-grid', 24)}</summary>
    <nav class="account-nav-panel" aria-label="Tabula apps">
      ${link('Tabula home', sites.home + '/')}
      ${link('Debate', sites.debate + '/')}
      ${link('Learn', sites.apex + '/learn/')}
      ${accountOn ? '' : link('Help', sites.apex + '/learn/')}
      <p class="account-nav-note">Links open in a new tab. This Events screen stays open.</p>
    </nav>
  </details>`;
  if (!accountOn) return apps;
  return `${apps}
  <details class="account-nav-menu fold" id="account-menu">
    <summary class="fold-row"><span class="sr-only">Account</span><span class="events-avatar">${icon('user-circle', 24)}</span></summary>
    <nav class="account-nav-panel" aria-label="Tabula account">
      ${sample ? link('Tabula home', sites.home + '/') : link('Sign in', signinFor(href), ' data-events-signin')}
      ${sample ? '<p class="account-nav-note">Sign in from Tabula home. Keep this tab open to keep your sample.</p>' : ''}
      ${link('Profile', sites.home + '/profile/')}
      ${link('School access', sites.home + '/teams/')}
      ${link('Your data', sites.home + '/data/')}
      ${link('Sign-in settings', sites.home + '/settings/')}
      ${link('Help', sites.apex + '/learn/')}
    </nav>
  </details>`;
}

export function mountAccountNavigation({ el, win = window, doc = document, accountOn = SCHOOL_ACCOUNT_ON }) {
  el.innerHTML = navigationHtml(win.location.href, { accountOn });
  const menus = [...el.querySelectorAll('details')];
  const close = (except) => menus.forEach((menu) => { if (menu !== except && !(except && menu.contains(except))) menu.open = false; });
  menus.forEach((menu) => menu.querySelector('summary').addEventListener('click', () => close(menu)));
  el.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const menu = event.target.closest('details[open]');
    if (!menu?.open) return;
    event.preventDefault(); event.stopPropagation(); menu.open = false;
    menu.querySelector('summary').focus();
  });
  doc.addEventListener('click', (event) => { if (!el.contains(event.target)) close(); });
  doc.addEventListener('focusin', (event) => { if (!el.contains(event.target)) close(); });
  // Update at activation too: a caller can change the hash before hashchange fires.
  const refresh = () => {
    const signin = el.querySelector('[data-events-signin]');
    if (signin) signin.href = signinFor(win.location.href);
  };
  el.addEventListener('click', (event) => {
    const anchor = event.target.closest('a');
    if (!anchor) return;
    refresh();
    close();
    (mobile.matches ? el.querySelector(':scope > details > summary') : anchor.closest('details').querySelector('summary')).focus();
  });
  const mobile = win.matchMedia('(max-width: 560px)');
  // On a phone one menu holds the header's utilities: the account menu, or Apps when there is no account menu.
  const panel = el.querySelector(accountOn ? '#account-menu > nav' : '#apps-menu > nav');
  panel.classList.add('utility-panel'); // the phone utility styles in app.css follow this class
  const controls = [...(accountOn ? ['#apps-menu'] : []), '#nav-settings', '.bar-nav a[href="?demo=events"]', '#mode-menu', '#offline-chip'].map(selector => {
    const node = doc.querySelector(selector), slot = doc.createComment('mobile utility home');
    node.before(slot); return { node, slot };
  });
  const place = () => {
    close();
    for (const { node, slot } of controls) {
      if (mobile.matches) panel.append(node); else slot.after(node);
    }
  };
  mobile.addEventListener('change', place); place();
  win.addEventListener('hashchange', refresh);
}
