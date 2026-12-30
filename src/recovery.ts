import { useCallback, useEffect, useRef, useState } from 'react';
import { Actions, DockLocation, type Model } from 'flexlayout-react';
import { confirm as confirmDialog } from '@tauri-apps/plugin-dialog';
import { documentTabset, revealTab } from './dockPanels';
import { fileTab, loadLayout } from './layout';
import { hasWaitingSession, loadSession, restoreFiles, saveSession, type Session } from './session';
import { activateWorkspace, native, type OpenFile } from './workspace';

export interface WorkspaceState { root: string | null; files: Record<string, OpenFile>; model: Model; activeFile: string }

/** Restores the last session at startup, checkpoints it while it changes, and saves it before the window closes. */
export function useRecovery({ root, files, model, activeFile, layoutVersion, filesRef, fileBusyRef, onRestore, remember, notify }: WorkspaceState & {
  /** Increases when the docking layout changes, since the model itself is mutable. */
  layoutVersion: number;
  filesRef: { readonly current: Record<string, OpenFile> };
  fileBusyRef: { readonly current: boolean };
  /** Must be stable, because a new function restores the session again. */
  onRestore: (state: WorkspaceState) => void;
  remember: (root: string) => void;
  notify: (message: string) => void;
}) {
  const [sessionReady, setSessionReady] = useState(false);
  const [recoveryBlocked, setRecoveryBlocked] = useState('');
  const [recoveryWarning, setRecoveryWarning] = useState('');
  const [recoveryError, setRecoveryError] = useState('');
  const [recoveryLocked, setRecoveryLocked] = useState(false);
  const [checkpointTime, setCheckpointTime] = useState('');
  const [closing, setClosing] = useState(false);
  const checkpointTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const sessionRef = useRef({ root, files, activeFile, model, sessionReady, recoveryLocked });
  sessionRef.current = { root, files, activeFile, model, sessionReady, recoveryLocked };

  const snapshot = useCallback((): Session => {
    const current = sessionRef.current;
    return { version: 1, root: current.root, files: Object.values(current.files), activeFile: current.activeFile, layout: current.model.toJson() };
  }, []);
  const checkpoint = useCallback(async () => {
    if (!sessionRef.current.sessionReady || sessionRef.current.recoveryLocked) return false;
    try {
      await saveSession(snapshot());
      setRecoveryError(''); setCheckpointTime(checkpointTimer.current ? '' : new Date().toLocaleTimeString());
      return true;
    } catch (error) { setRecoveryError(`Recovery could not be saved: ${String(error)}. Save your files before closing.`); return false; }
  }, [snapshot]);

  const recoverSession = useCallback(async () => {
    setSessionReady(false);
    try {
      const saved = await loadSession();
      const warnings: string[] = [];
      if (saved) {
        let openedRoot = saved.root;
        let blocked = '';
        if (saved.root && native) {
          try { openedRoot = await activateWorkspace(saved.root); }
          catch (error) { blocked = `Could not reopen ${saved.root}: ${String(error)}. Recovered buffers are preserved; reopen the project before saving to disk.`; }
        }
        const restored = blocked ? { files: Object.fromEntries(saved.files.map(file => [file.path, file])), warnings: [], recovered: saved.files.filter(file => file.content !== file.saved).length } : await restoreFiles(saved.files);
        const nextModel = loadLayout(saved.layout, new Set(Object.keys(restored.files)));
        // Include buffers whose original docking group no longer exists.
        const target = documentTabset(nextModel)!;
        for (const file of Object.values(restored.files)) {
          if (!fileTab(nextModel, file.path)) nextModel.doAction(Actions.addNode({ type: 'tab', id: `file:${file.path}`, name: file.name, component: 'file', config: { path: file.path } }, target.getId(), DockLocation.CENTER, -1));
        }
        const selected = restored.files[saved.activeFile] ? saved.activeFile : Object.keys(restored.files)[0] || '';
        if (selected) revealTab(nextModel, fileTab(nextModel, selected)!);
        onRestore({ root: openedRoot, files: restored.files, model: nextModel, activeFile: selected });
        if (openedRoot && !blocked) remember(openedRoot);
        setRecoveryBlocked(blocked); warnings.push(...restored.warnings);
        setRecoveryLocked(false); setRecoveryError('');
        if (restored.recovered) notify(`Recovered unsaved changes in ${restored.recovered} file(s).`);
      }
      if (await hasWaitingSession().catch(() => false)) warnings.push('A closed Leve window left unsaved edits. Open another Leve window to recover them.');
      setRecoveryWarning(warnings.join(' '));
    } catch (error) { setRecoveryLocked(true); setRecoveryError(`Could not load recovery: ${String(error)}. Existing data has been preserved.`); }
    finally { setSessionReady(true); }
  }, [notify, remember, onRestore]);
  useEffect(() => { void recoverSession(); }, [recoverSession]);
  useEffect(() => {
    if (!sessionReady || recoveryLocked) return;
    setCheckpointTime('');
    if (checkpointTimer.current) return;
    // Throttle checkpoints so continuous typing is backed up too.
    checkpointTimer.current = setTimeout(() => { checkpointTimer.current = undefined; void checkpoint(); }, 400);
  }, [files, root, activeFile, model, layoutVersion, sessionReady, recoveryLocked, checkpoint]);
  useEffect(() => () => { if (checkpointTimer.current) clearTimeout(checkpointTimer.current); }, []);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!sessionRef.current.sessionReady) return;
      if (sessionRef.current.recoveryLocked) {
        if (Object.values(filesRef.current).some(file => file.content !== file.saved)) { event.preventDefault(); event.returnValue = ''; }
        return;
      }
      try { void saveSession(snapshot()).catch(error => setRecoveryError(String(error))); }
      catch { event.preventDefault(); event.returnValue = ''; }
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [snapshot]);

  useEffect(() => {
    if (!native) return;
    let dispose: (() => void) | undefined;
    let cancelled = false;
    void import('@tauri-apps/api/window').then(async ({ getCurrentWindow }) => {
      const stop = await getCurrentWindow().onCloseRequested(async event => {
        event.preventDefault();
        if (fileBusyRef.current) return;
        setClosing(true);
        if (await checkpoint() || await confirmDialog('Recovery could not be saved. Close anyway? Unsaved changes may be lost.', { title: 'Recovery unavailable', kind: 'warning' })) await getCurrentWindow().destroy();
        else setClosing(false);
      });
      if (cancelled) stop(); else dispose = stop;
    });
    return () => { cancelled = true; dispose?.(); };
  }, [checkpoint]);

  /** Stops protecting the stored session, because the user chose to replace it. */
  const resetRecovery = () => { setRecoveryLocked(false); setRecoveryBlocked(''); setRecoveryWarning(''); setRecoveryError(''); };
  const unlockRecovery = () => { setRecoveryLocked(false); setRecoveryError(''); };
  const dismissWarning = () => setRecoveryWarning('');
  return { sessionReady, recoveryBlocked, recoveryWarning, recoveryError, recoveryLocked, checkpointTime, closing, checkpoint, recoverSession, resetRecovery, unlockRecovery, dismissWarning };
}
