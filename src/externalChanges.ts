import { useCallback, useEffect, useRef, useState } from 'react';
import { fileStamps, readFile, type OpenFile } from './workspace';

const CHECK_INTERVAL = 1500;

/** The disk content that conflicts with unsaved edits, and the baseline those edits started from. */
interface Conflict { saved: string; disk: string; dismissed?: boolean }

/** Watches open files for changes made outside Leve. Reloads clean files and lists those with unsaved edits. */
export function useExternalChanges({ files, enabled, busy, reload, markSaved, reloadImage }: {
  files: { readonly current: Record<string, OpenFile> };
  enabled: boolean;
  /** Whether Leve itself may be changing this file. */
  busy: (path: string) => boolean;
  reload: (file: OpenFile, content: string) => void;
  markSaved: (file: OpenFile) => void;
  reloadImage: (path: string) => void;
}) {
  const [conflicts, setConflicts] = useState<Record<string, Conflict>>({});
  const actions = useRef({ busy, reload, markSaved, reloadImage });
  actions.current = { busy, reload, markSaved, reloadImage };

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let checking = false;
    // Reading every open file each time would be slow, so contents are read only when a stamp changes.
    const seen = new Map<string, string>();
    const changedWhileDirty = new Set<string>();

    const checkFile = async (path: string, stamp: string) => {
      const file = files.current[path];
      const { busy, reload, markSaved, reloadImage } = actions.current;
      if (!file || busy(path)) return;
      const clean = file.content === file.saved;
      if (seen.get(path) === stamp && !(clean && changedWhileDirty.has(path))) return;
      if (file.image) {
        if (seen.has(path)) reloadImage(path);
        seen.set(path, stamp);
        return;
      }
      const disk = await readFile(path);
      // Check again later if the buffer changed during the read.
      if (!active || files.current[path] !== file || actions.current.busy(path)) return;
      seen.set(path, stamp);
      changedWhileDirty.delete(path);
      if (disk === file.saved) setConflicts(previous => {
        if (!Object.hasOwn(previous, path)) return previous;
        const next = { ...previous }; delete next[path]; return next;
      });
      else if (clean) reload(file, disk);
      else if (disk === file.content) markSaved(file);
      else {
        changedWhileDirty.add(path);
        setConflicts(previous => previous[path]?.disk === disk && previous[path].saved === file.saved ? previous
          : { ...previous, [path]: { saved: file.saved, disk } });
      }
    };

    const check = async () => {
      if (checking) return;
      clearTimeout(timer);
      checking = true;
      try {
        const paths = Object.keys(files.current);
        for (const path of [...seen.keys()]) if (!Object.hasOwn(files.current, path)) { seen.delete(path); changedWhileDirty.delete(path); }
        if (paths.length && !document.hidden) {
          const stamps = await fileStamps(paths);
          for (const [index, path] of paths.entries()) {
            if (!active) return;
            const stamp = stamps[index];
            if (stamp === null) continue; // Missing files keep their buffers.
            // A file can be locked while another program writes it. The next check tries again.
            await checkFile(path, stamp).catch(() => {});
          }
        }
      } catch { /* The next check tries again. */ }
      finally {
        checking = false;
        if (active) timer = setTimeout(() => void check(), CHECK_INTERVAL);
      }
    };
    const onFocus = () => void check();
    window.addEventListener('focus', onFocus);
    void check();
    return () => { active = false; clearTimeout(timer); window.removeEventListener('focus', onFocus); };
  }, [enabled, files]);

  // Saving, reloading, renaming, or undoing the edits resolves a conflict.
  const current = Object.entries(conflicts).flatMap(([path, conflict]) => {
    const file = Object.hasOwn(files.current, path) ? files.current[path] : undefined;
    return file && !conflict.dismissed && file.saved === conflict.saved && file.content !== file.saved ? [file] : [];
  });
  const dismiss = useCallback(() => setConflicts(previous => Object.fromEntries(
    Object.entries(previous).map(([path, conflict]) => [path, { ...conflict, dismissed: true }]))), []);
  return { conflicts: current, dismiss };
}
