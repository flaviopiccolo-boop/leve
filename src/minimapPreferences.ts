const storageKey = 'leve.minimap-lines.v1';
const enabledKey = 'leve.minimap-enabled.v1';

export const minimapLineOptions = [
  { value: '200', label: '200 lines' },
  { value: '300', label: '300 lines' },
  { value: 'all', label: 'All lines' },
] as const;

export type MinimapLines = (typeof minimapLineOptions)[number]['value'];
export const defaultMinimapLines: MinimapLines = '200';

export function parseMinimapLines(value: string | null): MinimapLines {
  return minimapLineOptions.find(option => option.value === value)?.value ?? defaultMinimapLines;
}

export function loadMinimapLines(): MinimapLines {
  try { return parseMinimapLines(localStorage.getItem(storageKey)); }
  catch { return defaultMinimapLines; }
}

export function saveMinimapLines(value: MinimapLines) {
  try { localStorage.setItem(storageKey, value); }
  catch { /* Keep applying changes in memory when storage is unavailable. */ }
}

export function loadMinimapEnabled(): boolean {
  try { return localStorage.getItem(enabledKey) !== 'false'; }
  catch { return true; }
}

export function saveMinimapEnabled(enabled: boolean) {
  try { localStorage.setItem(enabledKey, String(enabled)); }
  catch { /* Keep applying changes in memory when storage is unavailable. */ }
}
