// Shared native disclosure: plus when closed, minus when open; the full row remains the control.
import { escapeHtml as esc } from '../../core/sheets.js';
import { icon } from './icons.js';

// The summary of a fold as HTML text. label: the words (HTML text, already escaped); extra: more HTML after the label
// (a value in words, a pill), or nothing.
export const foldSummaryHtml = (label, extra) => `<summary class="fold-row"><span class="fold-label">${label}</span>${extra || ''}${icon('plus', 20)}${icon('minus', 20)}</summary>`;

// A quiet value after the label ("Prelim · Only me"), with an id so the screen can change it in place.
export const foldValueHtml = (text, id) => `<span class="fold-value muted"${id ? ` id="${esc(id)}"` : ''}>${esc(text)}</span>`;
