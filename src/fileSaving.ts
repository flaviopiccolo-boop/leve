import { useCallback, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { flushSync } from 'react-dom';
import { confirm as confirmDialog } from '@tauri-apps/plugin-dialog';
import { useExternalChanges } from './externalChanges';
import { convertEncoding, textEncoding, type TextEncoding } from './textEncoding';
import { native, readFile, writeFile, type OpenFile } from './workspace';

const hasUnsavedText = (file: OpenFile) => !file.image && file.content !== file.saved;

/** Saves open files, reopens them from disk, and follows changes made to them by other programs. */
export function useFileSaving({ root, files, filesRef, setFiles, saving, generation, fileBusy, setFileBusy, fileBusyRef, sessionReady, recoveryBlocked, switchingProject, closing, onReopen, refreshGit, notify }: {
  root: string | null;
  files: Record<string, OpenFile>;
  /** The latest files, which can be ahead of the rendered ones. */
  filesRef: RefObject<Record<string, OpenFile>>;
  setFiles: Dispatch<SetStateAction<Record<string, OpenFile>>>;
  /** Paths being written right now. */
  saving: RefObject<Set<string>>;
  /** Changes when the project or its paths change, so that late results are dropped. */
  generation: RefObject<number>;
  fileBusy: boolean; setFileBusy: (busy: boolean) => void; fileBusyRef: RefObject<boolean>;
  sessionReady: boolean; recoveryBlocked: string; switchingProject: boolean; closing: boolean;
  onReopen: () => void; refreshGit: () => void;
  notify: (message: string, persistent?: boolean) => void;
}) {
  // A new buffer version recreates the editor. A new disk version updates its text in place.
  const [bufferVersions, setBufferVersions] = useState<Record<string, number>>({});
  const [diskVersions, setDiskVersions] = useState<Record<string, number>>({});
  const remountEditors = (paths: string[]) => setBufferVersions(previous => ({ ...previous, ...Object.fromEntries(paths.map(path => [path, (previous[path] ?? 0) + 1])) }));
  const resetVersions = () => setBufferVersions({});

  const persistFile = useCallback(async (file: OpenFile, content: string, encoding?: TextEncoding) => {
    const currentGeneration = generation.current;
    await writeFile({ ...file, content });
    if (generation.current !== currentGeneration) return false;
    setFiles(previous => {
      if (!Object.hasOwn(previous, file.path)) return previous;
      const current = previous[file.path];
      const currentContent = encoding ? convertEncoding(current.content, encoding) ?? current.content : current.content;
      return { ...previous, [file.path]: { ...current, saved: content, content: currentContent } };
    });
    return true;
  }, []);

  const saveFile = useCallback(async (path: string, encoding?: TextEncoding) => {
    if (fileBusyRef.current) return;
    if (recoveryBlocked) { notify('Reopen the original project before saving recovered changes to disk.'); return; }
    const file = filesRef.current[path];
    if (!file || file.image || saving.current.has(path)) return;
    const content = encoding ? convertEncoding(file.content, encoding) : file.content;
    if (content === null) { notify('This file starts with a U+FEFF character that requires a BOM to preserve it.'); return; }
    if (content === file.saved && content === file.content) return;
    saving.current.add(path);
    try {
      if (!await persistFile(file, content, encoding)) return;
      refreshGit();
      notify(native || root ? `${file.name} saved.` : `${file.name} saved only in this demo session.`);
    } catch (error) { notify(`Could not save file: ${String(error)}`); }
    finally { saving.current.delete(path); }
  }, [notify, root, recoveryBlocked, refreshGit, persistFile]);

  const canSaveAll = !fileBusy && !switchingProject && !closing && !recoveryBlocked && Object.values(files).some(hasUnsavedText);
  const saveAll = async () => {
    if (fileBusyRef.current || switchingProject || closing || recoveryBlocked) return;
    if (saving.current.size) { notify('Wait for the current save to finish, then try Save All again.'); return; }
    const pending = Object.values(filesRef.current).filter(hasUnsavedText);
    if (!pending.length) return;
    fileBusyRef.current = true;
    setFileBusy(true);
    const failures: string[] = [];
    let saved = 0;
    try {
      for (const file of pending) {
        try { if (await persistFile(file, file.content)) saved++; }
        catch (error) { failures.push(`${file.path} — ${error instanceof Error ? error.message : String(error)}`); }
      }
      if (saved) refreshGit();
      const summary = `Saved ${saved} ${saved === 1 ? 'file' : 'files'}${root ? '.' : ' in this demo session.'}`;
      notify(failures.length ? `${summary}\nCould not save ${failures.length} ${failures.length === 1 ? 'file' : 'files'}.\n${failures.join('\n')}` : summary, failures.length > 0);
    } finally { fileBusyRef.current = false; setFileBusy(false); }
  };

  const reopenTextFile = async (path: string) => {
    const file = Object.hasOwn(filesRef.current, path) ? filesRef.current[path] : undefined;
    if (!file || file.image || fileBusyRef.current || saving.current.has(path) || recoveryBlocked || switchingProject || closing) return;
    fileBusyRef.current = true;
    setFileBusy(true);
    try {
      if (file.content !== file.saved) {
        const message = `Discard unsaved changes and reopen ${file.name}?`;
        if (!(native ? await confirmDialog(message, { title: 'Reopen file', kind: 'warning' }) : window.confirm(message))) return;
      }
      const content = await readFile(path);
      if (filesRef.current[path] !== file) throw new Error('The open file changed. Try again.');
      const updated = { ...filesRef.current, [path]: { ...file, content, saved: content, lineEnding: undefined } };
      filesRef.current = updated;
      setFiles(updated);
      remountEditors([path]);
      onReopen();
      refreshGit();
      notify(`${file.name} reopened as ${textEncoding(content)}.`);
    } catch (error) { notify(`Could not reopen file: ${String(error)}`); }
    finally { fileBusyRef.current = false; setFileBusy(false); }
  };

  const updateFromDisk = (file: OpenFile, change: Partial<OpenFile>) => {
    const updated = { ...filesRef.current, [file.path]: { ...file, ...change } };
    filesRef.current = updated;
    setFiles(updated);
    refreshGit();
  };
  const externalChanges = useExternalChanges({
    files: filesRef,
    enabled: sessionReady && !recoveryBlocked && !switchingProject && !closing,
    busy: path => fileBusyRef.current || saving.current.has(path),
    // Update the editor in the same step, before another key press can reach the old text.
    reload: (file, content) => flushSync(() => {
      updateFromDisk(file, { content, saved: content, lineEnding: undefined });
      setDiskVersions(previous => ({ ...previous, [file.path]: (previous[file.path] ?? 0) + 1 }));
    }),
    markSaved: file => updateFromDisk(file, { saved: file.content }),
    reloadImage: path => remountEditors([path]),
  });

  return { saveFile, canSaveAll, saveAll, reopenTextFile, externalChanges, bufferVersions, diskVersions, remountEditors, resetVersions };
}
