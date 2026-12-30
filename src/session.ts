import { invoke } from '@tauri-apps/api/core';
import type { IJsonModel } from 'flexlayout-react';
import { isAbsolutePath, native, readFile, type OpenFile } from './workspace';

export interface Session {
  version: 1;
  root: string | null;
  files: OpenFile[];
  activeFile: string;
  layout: IJsonModel;
}

const KEY = 'leve.session.v1';
const WINDOW_KEY = 'leve.session.window';
const MAX_WINDOWS = 32;
let writes: Promise<void> = Promise.resolve();

// The browser preview keeps one snapshot per tab, as session.rs does per window in the desktop app.
const previewKeys = Array.from({ length: MAX_WINDOWS }, (_, index) => index ? `${KEY}.${index + 1}` : KEY);
let previewKey = KEY;
let previewClaim: Promise<void> | undefined;

function hasUnsavedPreview(key: string) {
  const data = localStorage.getItem(key);
  if (!data) return false;
  try { return (JSON.parse(data) as Session).files.some(file => file.content !== file.saved); }
  catch { return true; }
}

/** The browser releases the lock when the tab closes, reloads, or crashes. */
function lockPreview(key: string, options: LockOptions): Promise<boolean> {
  return new Promise(resolve => {
    navigator.locks.request(key, options, lock => {
      resolve(!!lock);
      return lock ? new Promise<void>(() => {}) : undefined;
    }).catch(() => resolve(false));
  });
}

async function claimPreview() {
  if (!navigator.locks) return;
  const claim = async (key: string, options: LockOptions) => {
    if (!await lockPreview(key, options)) return false;
    previewKey = key;
    sessionStorage.setItem(WINDOW_KEY, key);
    return true;
  };
  // After a reload, the previous page may take a moment to release this tab's snapshot.
  const own = sessionStorage.getItem(WINDOW_KEY);
  if (own && previewKeys.includes(own) && await claim(own, { signal: AbortSignal.timeout(1000) })) return;
  const [main, ...others] = previewKeys;
  for (const key of [main, ...others.filter(hasUnsavedPreview), ...others]) {
    if (await claim(key, { ifAvailable: true })) return;
  }
  throw new Error(`Recovery supports up to ${MAX_WINDOWS} windows.`);
}

/** Whether a closed window left unsaved edits that another window would restore. */
export async function hasWaitingSession(): Promise<boolean> {
  if (native) return await invoke<boolean>('session_waiting') === true;
  if (!navigator.locks) return false;
  const held = new Set((await navigator.locks.query()).held?.map(lock => lock.name));
  return previewKeys.slice(1).some(key => !held.has(key) && hasUnsavedPreview(key));
}

export async function loadSession(): Promise<Session | null> {
  if (!native) await (previewClaim ??= claimPreview());
  const data = native ? await invoke<Session | null>('session_load') : JSON.parse(localStorage.getItem(previewKey) || 'null');
  if (!data) return null;
  if (data.version !== 1 || !Array.isArray(data.files) || data.files.length > 100 ||
      !(data.root === null || typeof data.root === 'string') || typeof data.activeFile !== 'string' || !data.layout ||
      data.files.some((file: OpenFile) => !file || typeof file.path !== 'string' || typeof file.name !== 'string' || typeof file.content !== 'string' || typeof file.saved !== 'string' ||
        (file.lineEnding !== undefined && !['LF', 'CRLF', 'CR'].includes(file.lineEnding)) ||
        (file.image !== undefined && (file.image !== true || file.content !== '' || file.saved !== '')))) {
    throw new Error('Invalid recovery data. The existing snapshot has been preserved.');
  }
  return data;
}

export function saveSession(session: Session): Promise<void> {
  if (!native) {
    localStorage.setItem(previewKey, JSON.stringify(session));
    return Promise.resolve();
  }
  const write = writes.catch(() => {}).then(() => invoke<void>('session_save', { session }));
  writes = write;
  return write;
}

export async function restoreFiles(savedFiles: OpenFile[]): Promise<{ files: Record<string, OpenFile>; warnings: string[]; recovered: number }> {
  const files: Record<string, OpenFile> = Object.create(null);
  const warnings: string[] = [];
  let recovered = 0;
  for (const file of savedFiles) {
    if (native && isAbsolutePath(file.path)) {
      try { await invoke('prepare_dropped_file', { path: file.path }); }
      catch { /* Recovered edits remain available when the file is missing. */ }
    }
    if (file.image) {
      // The viewer reloads from disk when its tab is shown.
      files[file.path] = file;
    } else if (file.content !== file.saved) {
      files[file.path] = file;
      recovered += 1;
      try {
        const disk = await readFile(file.path);
        if (disk === file.content) { files[file.path] = { ...file, saved: disk }; recovered -= 1; }
        else if (disk !== file.saved) warnings.push(`${file.name} changed on disk. Recovered edits were kept; saving will check for a conflict.`);
      }
      catch { warnings.push(`${file.name} is unavailable on disk. Its recovered edits were kept.`); }
    } else {
      try {
        const content = await readFile(file.path);
        if (typeof content !== 'string') throw new Error('File not found');
        files[file.path] = { ...file, content, saved: content, lineEnding: content === file.saved ? file.lineEnding : undefined };
      } catch { warnings.push(`${file.name} could not be reopened.`); }
    }
  }
  return { files, warnings, recovered };
}
