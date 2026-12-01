import { escapeHtml } from './dom.js';

export const selectOptions = (items, selected) => items.map(([value, label]) =>
  `<option value="${escapeHtml(value)}" ${value === selected ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('');
