// Tabula Speech Events: the Rooms list (docs/events/ARCHITECTURE.md §5 screen 1, §6.3 the room record; step E1). Pure:
// it groups the saved rooms by day, says what each row shows, and builds the list's HTML text. app.js puts it on the page.
import { escapeHtml as esc } from '../../core/sheets.js';
import { roomEvent } from './room.js';
import { ROOM_WORDS, roomWord } from './state-words.js';

// The words for a room's state on its row. They live in state-words.js; old saved states keep their ids.
export const STATE_LABEL = ROOM_WORDS;

// The local day of a time, as YYYY-MM-DD (the list groups by tournament day).
export const dayOf = (t) => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

// Rooms grouped by day, newest day first; inside a day, the newest room first. A broken record (no id or no time) is
// left out of the list, never shown half-drawn.
export function groupRoomsByDay(rooms) {
  const ok = (rooms || []).filter((r) => r && r.id && Number.isFinite(r.createdAt));
  const days = new Map();
  for (const r of ok.slice().sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))) {
    const d = dayOf(r.createdAt);
    if (!days.has(d)) days.set(d, []);
    days.get(d).push(r);
  }
  return [...days.keys()].sort().reverse().map((day) => ({ day, rooms: days.get(day) }));
}

// The round line of a room: tournament (when asked), round and flight, joined with " · " (the Rooms row and the room
// screen title both use it).
export const roundLine = (room, withTournament) => [withTournament ? room.tournament : '', room.round, room.flight ? 'Flight ' + room.flight : ''].filter(Boolean).join(' · ');

// What one row shows: the event name, the round, the number of entries and the state.
// events: the events registry (core/defs.js); a room names its event's id and version.
export function roomRow(room, events) {
  const ev = roomEvent(events, room);
  const n = (room.entries || []).length;
  return {
    id: room.id,
    name: ev ? ev.name : 'Custom event',
    round: roundLine(room, true),
    count: n + (n === 1 ? ' entry' : ' entries'),
    state: roomWord(room.state),
  };
}

// The Rooms list as HTML text: one section per day, one row per room; each row opens its room (step E4) and has a
// Delete button (step S2: delete with Undo; app.js runs it). Every text is escaped.
export function roomsHtml(groups, events) {
  return groups.map((g) => `<section class="room-day" aria-label="${esc(g.day)}"><h2>${esc(g.day)}</h2><ul class="room-list">`
    + g.rooms.map((r) => { const row = roomRow(r, events); return `<li><a class="room-link" href="#/room/${encodeURIComponent(row.id)}"><span class="room-name">${esc(row.name)}</span><span>${esc(row.round)}</span><span class="room-meta">${esc(row.count)} · ${esc(row.state)}</span></a><button class="b small quiet room-del" type="button" data-del="${esc(row.id)}" aria-label="Delete ${esc(row.name)} ${esc(row.round || 'round')}">Delete</button></li>`; }).join('')
    + '</ul></section>').join('');
}
