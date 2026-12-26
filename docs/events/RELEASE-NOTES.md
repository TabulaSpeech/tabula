# Speech Events: release notes

What changes for judges in each Speech Events release, newest first.

**Status:** the beta is live at events.tabulaspeech.com. The live release is the current release; Settings → About shows its id.

## How a release is named

Each build gets a release id. Settings, About and help shows it, and the "Send feedback" email and the backup file carry it.
The id always names the release that runs the page, also while a newer release waits for a reload.

- **A built page:** the first 7 characters of the commit the build came from, then the day it was built, for example
  `1a2b3c4 2026-01-15`. The deploy build writes them into its copy of `events/js/release.js`, and the service worker
  caches that file with the rest of the release. So the page reads the id from its own files, with no network. A `+`
  after the commit means the build had changes that were not committed. The build also writes the same values to
  `version.json` (`{ "sha", "builtAt", "mode" }`, the same shape as the debate app), which shows which release is live on the
  host. The page does not read it. A deploy that changes no file the page loads does not install a new release, so
  a device can show an earlier commit than `version.json` for the same files.
- **The page run from the repo:** `release.js` is empty there, so the page shows the release the service worker saved
  on the device, for example `offline 387a7ee`. That name is a hash of every file the page loads (`events/sw-files.js`).
- **Neither:** `unknown`.

While a newer release waits, Settings, About and help adds one line under the id: "A newer release is ready. It starts when
you reload."

`version.json` is never cached: `events/_headers` says `no-cache` for it, and the service worker does not list it.

## Beta

The first beta. Speech Events stores rounds on the judge's device. There is no sign-in and no sync. AI clean-up is
optional and uses the judge's own key.

- **Install.** The page can be added to the home screen and opens with no internet once it is ready for offline.
- **Keep my rounds.** The page asks the browser to keep its data, and Settings says plainly whether the browser keeps
  it.
- **Backup reminder.** When the judging day is over and something changed since the last backup, My day offers to
  download one. A Congress-only day counts too: the day is over once every session today has its ranks copied or is
  marked submitted. A Congress session started one day and handed in the next counts for the day it was handed in.
- **Add to Home Screen (iPhone and iPad).** In Safari, My day shows three short steps to add the app to the Home
  Screen, because Safari can delete a site's data after about 7 days without a visit. It shows at most once a day and
  has a "Don't show again" choice. A judge with rounds already saved is told to download a backup and restore it in
  the Home Screen app, which keeps its own copy. A judge with no rounds yet is told to add the app before the first
  round, because rounds saved in Safari do not move to the Home Screen app by themselves.
- **May delete warning.** When the browser says it may delete the saved data, My day shows one line with "Download a
  backup" and, where it helps, "How to keep it". "Not today" hides it until the next day.
- **Save as PDF.** The Review screen ends with "Save a copy". Once the ranks and comments are copied, "Save as PDF" is
  the one main button. The PDF holds the entry codes, times and what the judge typed, not student names.
- **One Events tab at a time.** A second tab waits until you close the active tab and choose Retry. After an update,
  close or reload every other Events tab before you use the data controls. An older page must reload before the new
  one-tab protection can apply to it.
- **Data lifetime.** Settings, Data can auto-delete old rounds 7, 30 or 90 days after your last change (off by default), and a
  past day left with no rounds. It keeps a round not yet marked submitted, a round with comments open, and a Congress
  chamber still open, and shows Undo while the tab is open. **Restore a backup** lists what a backup file holds before any restore. **Wrap up the
  season** saves a backup, asks whether it saved, then offers Clear this device.
- **Season file and My season.** Settings, Data has "Save my season file": the judge's rounds as one file, codes
  only unless the judge ticks the box for names and comments. My season, reached from History, shows this device's
  rounds plus any season files the judge opens (for example one from Tabula Debate), merged by date, with counts per
  event and per tournament. Opened files stay on that page only and are not stored. Known gap: Congress sessions are
  not in the season file or on My season yet, the same as on History.
- **Clear this device.** Settings removes every Speech Events value on a shared computer, with an Undo while the tab
  is open. Tabula Debate data is not touched.
- **Congress (beta).** Chambers and sessions for Student Congress, marked as beta. The screen stays awake while a
  session is open (Log, Rank or Review), where the browser allows it. On the Log, a keyboard judge can press N for
  Next speech, Q for Start questions and E for End speech; the keys do nothing while you type in a box.
- **Speaker view.** From the room timer, the judge can open a full-screen clock to turn toward the speaker. It is off
  unless the judge opens it.
- **Security headers.** The host sends a strict Content-Security-Policy and other safety headers, so only this site's
  scripts run next to a judge's saved AI key.
- **Source code.** Settings, About and help links to the source code (AGPL).
- **Release id.** Settings, About and help shows which release the device runs, and backup files name it. It names the
  running release, also while an update waits.
- **Safe updates.** A new release waits while a round is open or a clock runs. When the page is quiet, it says
  "Update ready. It starts when you reload." with a Reload button. The page never reloads by itself.
  Known limits: a browser with no BroadcastChannel (Safari before 15.4), or a tab the browser
  has paused, cannot report an open round in that tab unless a clock runs there; that tab is never reloaded.
- **Send feedback.** Settings, About and help opens an email to support with the release id and the browser family filled in,
  and a reminder not to include student names. Nothing is sent until the judge sends it. A Known issues link sits
  next to it.
