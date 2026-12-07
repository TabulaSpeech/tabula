// Practice on your own: which practice view shows, from the page address. Pure, with no import from routes.js.
//   #/practice              Practice home        #/practice/runs           all runs
//   #/practice/pieces       the pieces           #/practice/pieces/<id>    one piece
//   #/practice/<event>      the practice room for that event (an event code such as "hi", never a label)
// runs and pieces are checked before event codes. Anything else under #/practice, and any query, opens home. The
// address holds event codes and opaque ids only, never a piece label or a note.
// ID_RE and EVENT_RE are copies of routes.js ID_RE (:25) and EVENT_RE (:27).
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const EVENT_RE = /^[a-z0-9-]{1,20}$/;
const RESERVED = ['runs', 'pieces'];

const route = (view, arg) => ({ screen: 'practice', view, arg: arg == null ? null : arg });

// The route for a hash, or null when the hash is not a practice address. eventIds (optional): the known event codes;
// with it, a room for a code that is not on the list opens home (a label slug also matches EVENT_RE).
export function parsePracticeRoute(hash, eventIds) {
  const raw = String(hash || '').replace(/^#\/?/, '');
  const q = raw.indexOf('?');
  const path = q < 0 ? raw : raw.slice(0, q);
  const parts = path.split('/').filter(Boolean);
  if (parts[0] !== 'practice') return null;
  if (q >= 0 || parts.length === 1) return route('home');
  if (parts.length === 2 && parts[1] === 'runs') return route('runs');
  if (parts[1] === 'pieces') {
    if (parts.length === 2) return route('pieces');
    if (parts.length === 3 && ID_RE.test(parts[2])) return route('piece', parts[2]);
    return route('home');
  }
  if (parts.length === 2 && !RESERVED.includes(parts[1]) && EVENT_RE.test(parts[1]) && (!eventIds || eventIds.includes(parts[1]))) return route('room', parts[1]);
  return route('home');
}

// The hash for a view (the reverse of parsePracticeRoute). A bad id or code gives home.
export function practiceHash(view, arg) {
  if (view === 'runs') return '#/practice/runs';
  if (view === 'pieces') return '#/practice/pieces';
  if (view === 'piece' && ID_RE.test(String(arg || ''))) return '#/practice/pieces/' + arg;
  if (view === 'room' && EVENT_RE.test(String(arg || '')) && !RESERVED.includes(arg)) return '#/practice/' + arg;
  return '#/practice';
}
