// Argument roles follow the National Debate Project manual, p. 11. No read-status inference.
'use strict';
(function (root) {
  const labels = Object.freeze({
    H: 'Harms', Inh: 'Inherency', S: 'Solvency', U: 'Uniqueness', 'N/U': 'Not unique',
    L: 'Link', 'N/L': 'No link', '!': 'Impact', CP: 'Counterplan', DA: 'Disadvantage',
    T: 'Topicality', K: 'Kritik', P: 'Plan', OV: 'Overview', UV: 'Underview',
    Obs: 'Observation', DR: 'Decision rule', F: 'Fiat', sig: 'Significance',
    std: 'Standard', 't/o': 'Takeout', 'Θ': 'Theory', TH: 'Threshold', VI: 'Voting issue',
    'T/': 'Turn', 'o/w': 'Outweighs', 'Ø': 'Dropped or conceded',
  });
  const name = code => labels[code] || (/^A[1-9]\d{0,2}$/.test(code || '') ? 'Advantage ' + code.slice(1) : '');
  const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const explicit = (title, prefix) => new RegExp('^' + escaped(prefix) + '(?=$|\\s|[:—–])', 'i').test(title);
  function infer(title, context = '') {
    if (typeof title !== 'string') return '';
    title = title.trim();
    if (explicit(title, 'NL')) return 'N/L';
    const advantage = title.match(/^(?:A|Advantage\s+)([1-9]\d{0,2})(?=$|\s|[:—–])/i);
    if (advantage) return 'A' + advantage[1];
    // These are debate claims, not neutral roles. Never infer them from prose.
    const claims = new Set(['T/', 'o/w', 'Ø']);
    for (const [code, label] of Object.entries(labels)) {
      if (explicit(title, code) || (!claims.has(code) && (title.toLowerCase() === label.toLowerCase() || new RegExp('^' + escaped(label) + '\\s*[:—–]', 'i').test(title)))) return code;
    }
    if (/^non[- ]unique\s*[:—–]/i.test(title)) return 'N/U';
    if (/^I(?:$|\s*[:—–])/i.test(title)) {
      if (/\b(inherency|case)\b/i.test(context) && !/\b(DA|disadvantage|impact)\b/i.test(context)) return 'Inh';
      if (/\b(DA|disadvantage|impact)\b/i.test(context) && !/\b(inherency|case)\b/i.test(context)) return '!';
    }
    return '';
  }
  function describe(entry, context = '') {
    const code = typeof entry.notation === 'string' ? entry.notation : infer(entry.title, context);
    return name(code) ? { code, label: name(code) } : null;
  }
  const api = { labels, name, infer, describe };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FlowNotation = api;
})(typeof window !== 'undefined' ? window : globalThis);
