// The Congress Log screen's own keys, on a core/keys.js createShortcutRegistry built over the app's shortcut list, so
// a Congress key can never take a key the rest of the app already uses (the registry refuses a clash). The list itself
// (N, Q, E) sits in events/js/keys.js, so the Settings keyboard sheet shows the same labels as the Log buttons.
// Single keys only, and never while a text box has focus: N, Q and E still type in the speaker search and the comment
// box. Each key presses the button on the screen with the same job, so a key does nothing a tap could not do.
import { createShortcutRegistry } from '../../core/keys.js';
import { SHORTCUTS, CONGRESS_SHORTCUTS, CONGRESS_SCOPE } from '../js/keys.js';

export { CONGRESS_SHORTCUTS, CONGRESS_SCOPE };

// The data-cact of the button a Congress shortcut action presses, or null.
export const buttonFor = (action) => { const s = CONGRESS_SHORTCUTS.find((x) => x.action === action); return s ? s.cact : null; };

// A registry over the app's shortcuts with the Congress keys added. Returns { keymap, remove }: keymap matches keys
// (core/keys.js keyAction); remove() takes the Congress keys out again when the screen closes.
export function congressKeymap() {
  const keymap = createShortcutRegistry(SHORTCUTS);
  const remove = keymap.add(CONGRESS_SHORTCUTS);
  return { keymap, remove };
}
