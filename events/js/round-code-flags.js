// Speech Events: the ship switch for team rounds opened with a code (events/js/round-code.js). Off: app.js never makes
// that part and never takes ?program= from the address, so the page makes no new request and shows nothing new. On:
// the server's own switch (speechSend on the profile) still decides for each team. Off until the release.
export const SPEECH_SEND_ON = false;
