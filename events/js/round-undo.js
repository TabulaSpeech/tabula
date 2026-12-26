// Speech Events: an Undo belongs to the round it was made in. The toast stays when the judge opens another screen or
// another round, so the Undo finds its round by id, saves it, and draws only a screen that shows that round.

// env: app.js { rooms, saveRoom, redrawRound }. id: the round's id. change(room) -> the round to save, or the same
// object (or null) for nothing. draw(): the asking screen's own draw. shown(): the round id that screen shows now.
// Returns true when the round was saved.
export function undoInRound(env, id, change, draw, shown) {
  const cur = (env.rooms() || []).find((r) => r && r.id === id);
  if (!cur) return false;
  const next = change(cur);
  if (!next || next === cur) return false;
  const saved = env.saveRoom(next) !== false;
  if (shown() === id) draw(); else if (env.redrawRound) env.redrawRound(id);
  return saved;
}
