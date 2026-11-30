// Source cues describe existing occurrence data. They never change read status.
'use strict';
const FlowSource = (() => {
  const shapes = {
    document: '<path d="M9.25 1.75H4a1.5 1.5 0 0 0-1.5 1.5v9.5A1.5 1.5 0 0 0 4 14.25h8a1.5 1.5 0 0 0 1.5-1.5V6Z"/><path d="M9 2v4.25h4.25M5.25 9h5.5M5.25 11.5h3.5"/>',
    audio: '<path d="M2 6.5v3M5 4v8M8 2.25v11.5M11 4v8M14 6.5v3"/>',
    check: '<path d="m3.25 8 3 3 6.5-6.5"/>',
    pending: '<circle cx="8" cy="8" r="4.5"/>',
    unread: '<circle cx="8" cy="8" r="5.5"/><path d="m4 12 8-8"/>',
  };
  const svg = name => `<svg data-source-icon="${name}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${shapes[name]}</svg>`;
  function describe(entry) {
    const source = entry.origin || entry.source;
    if (!['document', 'transcript', 'legacyAI'].includes(source)) return null;
    const icons = source === 'document' ? ['document'] : source === 'transcript' ? ['audio'] : [];
    let label = source === 'document' ? 'From document' : source === 'transcript' ? 'From transcription' : 'From earlier AI flow; source unavailable';
    let state = 'neutral';
    if (entry.status === 'unread') { icons.push('unread'); state = 'unread'; label += '. Marked not read'; }
    else if (entry.status === 'read') {
      if (entry.statusOverride) { icons.push('check'); state = 'confirmed'; label += '. Manually confirmed read'; }
      else if (entry.speech && entry.observations?.some(o => o.speech === entry.speech && typeof o.quote === 'string' && o.quote.trim() && Number.isSafeInteger(o.position) && o.position >= 0)) {
        if (source === 'document') icons.push('audio');
        state = 'matched'; label += '. Matched in transcript';
      } else { icons.push('check'); state = 'confirmed'; label += '. Confirmed read'; }
    } else if (source === 'document' || entry.from) { icons.push('pending'); state = 'pending'; label += '. Reading not confirmed'; }
    return { icons, label, state, legacy: source === 'legacyAI' };
  }
  function html(entry) {
    const cue = describe(entry);
    return cue ? `<button type="button" class="flow-source-cue" data-source-state="${cue.state}" aria-label="${cue.label}" data-tip="${cue.label}" data-tip-delay="800">${cue.legacy ? '<span aria-hidden="true">AI</span>' : ''}${cue.icons.map(svg).join('')}</button>` : '';
  }
  return { describe, html };
})();
