// Tabula Speech Events: the release this page runs, fixed when the files are built. Settings, About, the backup file
// and the "Send feedback" email name it (settings-screen.js). The page reads it from its own files, so it names the
// release that runs, also while a newer one waits (update-gate.js), and also offline.
// In the repo the values are empty. The deploy build (build-events.mjs, via stampRelease in events/build-sw.mjs) writes
// the commit and the build time into its copy of this file. The service worker caches that copy with the rest of the
// release, so the id always comes from the build that made the files that run.
// Keep the BUILD line on one line: stampRelease finds it by its exact form.
export const BUILD = Object.freeze({ sha: '', builtAt: '' });
