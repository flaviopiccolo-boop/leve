import { invoke } from '@tauri-apps/api/core';
import { native } from './workspace';

export async function copyText(text: string) {
  if (native) {
    await invoke('plugin:clipboard-manager|write_text', { text });
    return;
  }
  if (navigator.clipboard) {
    try { await navigator.clipboard.writeText(text); return; } catch { /* Fall back to a document selection. */ }
  }
  const previousFocus = document.activeElement;
  const input = document.createElement('textarea');
  input.value = text;
  input.readOnly = true;
  input.style.position = 'fixed';
  input.style.opacity = '0';
  document.body.appendChild(input);
  try {
    input.select();
    if (!document.execCommand('copy')) throw new Error('Clipboard unavailable');
  } finally {
    input.remove();
    if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
  }
}
