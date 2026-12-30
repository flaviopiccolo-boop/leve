import { useEffect, useRef } from 'react';
import { native } from './workspace';

/** Handles files dropped anywhere in the window. Only the desktop app receives their paths. */
export function useFileDrop(onDrop: (paths: string[]) => Promise<void>, notify: (message: string) => void) {
  const dropHandler = useRef(onDrop);
  dropHandler.current = onDrop;
  useEffect(() => {
    if (!native) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void import('@tauri-apps/api/webview').then(({ getCurrentWebview }) => getCurrentWebview().onDragDropEvent(event => {
      if (active && event.payload.type === 'drop') void dropHandler.current(event.payload.paths);
    })).then(dispose => { if (active) unlisten = dispose; else dispose(); })
      .catch(error => { if (active) notify(`Could not enable file drop: ${String(error)}`); });
    return () => { active = false; unlisten?.(); };
  }, [notify]);

  useEffect(() => {
    // Stop CodeMirror's default file-to-text insertion, including in browser preview.
    const guard = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault(); event.stopPropagation();
      if (event.type === 'drop' && !native) notify('Open the desktop app to open dropped files.');
    };
    window.addEventListener('dragover', guard, true);
    window.addEventListener('drop', guard, true);
    return () => { window.removeEventListener('dragover', guard, true); window.removeEventListener('drop', guard, true); };
  }, [notify]);
}
