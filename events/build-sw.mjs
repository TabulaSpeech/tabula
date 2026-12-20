// Tabula Speech Events: builds events/sw-files.js, the release the service worker caches, so the page opens with the
// network off. Run with: node events/build-sw.mjs   (after any change to a file the events page loads).
//
// The file list is not typed by hand. It is found from the real files, the same way the browser finds them:
//   - events/index.html: every <script src> and <link href>;
//   - every JS module reached from there: each static import (import ... from '...', import '...', export ... from);
//   - every CSS file: each url(...) and @import;
//   - the event data: events/js/data.js's own loader (loadEventData), run with a reader that notes each file it asks for;
//   - every file the worker loads with importScripts (assets/assigned-sw.js), so a change to it is a new release;
//   - every workspace module in the round-type router's registry (events/js/workspaces.js WORKSPACES), and what each
//     one imports. Today workspaces.js also imports them statically, so the main crawl finds them too; this seed keeps
//     them cached once a workspace loads on demand (EXPERIENCE.md §9).
// The release name is a content hash of that list (each path and its bytes). A change to any cached byte changes the
// hash, so sw-files.js changes, so the browser installs a new worker and replaces the whole cache at once.
// events/sw.test.mjs fails while sw-files.js is out of date.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { loadEventData } from './js/data.js';
import { WORKSPACES } from './js/workspaces.js';

const EVENTS = new URL('./', import.meta.url);
const ROOT = new URL('../', import.meta.url);
export const OUT = new URL('sw-files.js', EVENTS);

const read = (u) => readFileSync(u, 'utf8');
// Only a plain relative or root path is a file of this site. A full URL, a data: URL or a fragment is not followed.
const local = (ref) => ref && !/^[a-z][a-z0-9+.-]*:|^\/\/|^#/i.test(ref);
const resolve = (ref, from) => { const u = new URL(ref, from); u.search = ''; u.hash = ''; return u; };

const htmlRefs = (src) => [...src.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)\s*=\s*"([^"]+)"/gi)].map((m) => m[1]);
const manifestRefs = (src) => (JSON.parse(src).icons || []).map((icon) => icon.src);
const cssRefs = (src) => [
  ...[...src.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)].map((m) => m[2]),
  ...[...src.matchAll(/@import\s+(['"])([^'"]+)\1/gi)].map((m) => m[2]),
];
// A static import or re-export. Each line that starts an import must give a path, or the crawl stops: a form it cannot
// read would leave a file out of the cache with no warning.
export const jsRefs = (src, path) => {
  const refs = [...src.matchAll(/^\s*(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]/gm)].map((m) => m[1] || m[2]);
  const imports = (src.match(/^\s*import\b(?!\s*[(.])/gm) || []).length;
  const fromImports = refs.length - (src.match(/^\s*export\b[^'"`;]*?\bfrom\s*['"]/gm) || []).length;
  if (imports !== fromImports) throw new Error(path + ': an import line the crawl cannot read (' + imports + ' import lines, ' + fromImports + ' paths found)');
  return refs;
};

/** Every file the events page loads, as repo-root paths ('events/index.html', 'core/ui.js'), sorted. */
export async function pageFiles() {
  const seen = new Set();
  const registry = new URL('js/workspaces.js', EVENTS);
  // Every file the worker itself loads with importScripts (but its own file list), so a change to one of them changes
  // the release too (assets/assigned-sw.js: assigned rounds).
  const workerImports = [...read(new URL('sw.js', EVENTS)).matchAll(/importScripts\('([^']+)'\)/g)].map((m) => m[1]).filter((f) => f !== 'sw-files.js').map((f) => resolve(f, new URL('sw.js', EVENTS)));
  const todo = [new URL('index.html', EVENTS), ...Object.values(WORKSPACES).map((p) => resolve(p, registry)), new URL('kit/index.html', EVENTS), ...workerImports];
  while (todo.length) {
    const u = todo.pop();
    const path = u.href.slice(ROOT.href.length);
    if (seen.has(path)) continue;
    if (!u.href.startsWith(ROOT.href)) throw new Error('the events page loads a file outside the repo: ' + u.href);
    seen.add(path);
    const ext = path.slice(path.lastIndexOf('.'));
    if (!['.html', '.js', '.css', '.webmanifest'].includes(ext)) continue;
    const src = read(u);
    const refs = ext === '.webmanifest' ? manifestRefs(src) : ext === '.html' ? htmlRefs(src) : ext === '.css' ? cssRefs(src) : jsRefs(src, path);
    for (const r of refs) if (local(r)) todo.push(resolve(r, u));
  }
  // The event data: ask the real loader which files it reads.
  await loadEventData(async (p) => { seen.add('events/' + p); return JSON.parse(read(new URL(p, EVENTS))); });
  return [...seen].sort();
}

/** A repo-root path as the worker names it: relative to events/sw.js ('index.html', '../core/ui.js'). */
export const forWorker = (path) => (path.startsWith('events/') ? path.slice('events/'.length) : '../' + path);

/** The release name: the first 16 hex digits of a SHA-256 over each path and its bytes, in list order. */
// bytesOf(path) reads a repo-root path (the disk by default; tests pass their own).
export function releaseHash(paths, bytesOf = (p) => readFileSync(new URL(p, ROOT))) {
  const h = createHash('sha256');
  for (const p of paths) { h.update(p + '\0'); h.update(bytesOf(p)); h.update('\0'); }
  return h.digest('hex').slice(0, 16);
}

/** The text of events/sw-files.js for the files on disk now. */
export async function swFilesSource() {
  const paths = await pageFiles();
  return [
    '// Generated by events/build-sw.mjs from the files the events page loads. Do not edit: run node events/build-sw.mjs.',
    '// The service worker (events/sw.js) reads this with importScripts. Paths are relative to events/sw.js.',
    "self.TABULA_EVENTS_RELEASE = '" + releaseHash(paths) + "';",
    'self.TABULA_EVENTS_FILES = ' + JSON.stringify(paths.map(forWorker), null, 2) + ';',
    '',
  ].join('\n');
}

// ---------- the release id in the deploy build ----------
// events/js/release.js holds BUILD, the commit and the build time of the release the page runs. In the repo it is
// empty, so the release hash above does not change from one commit to the next. The deploy build (build-events.mjs)
// calls stampRelease on its output folder after it writes version.json: the copy of release.js it ships then names
// the same build as version.json. The worker caches that copy, so a page names the build that made its own files.
export const RELEASE_FILE = 'js/release.js'; // relative to the events output folder (and to events/ in the repo)
const BUILD_LINE = /^export const BUILD = Object\.freeze\(\{ sha: '', builtAt: '' \}\);$/m;

/** The text of release.js with { sha, builtAt } written in. Throws if the empty BUILD line is not there. */
export function stampedRelease(src, v) {
  const o = v || {};
  const sha = typeof o.sha === 'string' && /^([0-9a-f]{7,40}(-dirty)?|unknown)$/.test(o.sha) ? o.sha : 'unknown';
  const builtAt = typeof o.builtAt === 'string' && /^\d{4}-\d{2}-\d{2}T[0-9:.]+Z$/.test(o.builtAt) ? o.builtAt : '';
  if (!BUILD_LINE.test(src)) throw new Error(RELEASE_FILE + ': the empty BUILD line is missing, so the release id cannot be written');
  return src.replace(BUILD_LINE, () => 'export const BUILD = Object.freeze(' + JSON.stringify({ sha, builtAt }) + ');');
}

/** Write version.json's { sha, builtAt } into the built copy of release.js. out: the events output folder (a path). */
export function stampRelease(out) {
  const file = join(out, RELEASE_FILE);
  if (!existsSync(file)) throw new Error('build-events: ' + RELEASE_FILE + ' is not in the output, so the release id cannot be written');
  writeFileSync(file, stampedRelease(read(file), JSON.parse(read(join(out, 'version.json')))));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(OUT, await swFilesSource());
  console.log('Wrote ' + fileURLToPath(OUT));
}
