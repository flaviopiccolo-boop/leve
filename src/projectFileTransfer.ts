export const PROJECT_FILE_DROP = 'leve-project-file-drop';

// Tauri's native Windows drop handler blocks HTML5 drops. Use pointer events for
// drags inside Leve so external file drops can continue using the native handler.
export function startProjectFileDrag(event: PointerEvent, path: string, label: string, onDrag: () => void) {
  const document = (event.currentTarget as HTMLElement).ownerDocument;
  let preview: HTMLDivElement | undefined;
  let target: Element | null = null;
  const cleanup = () => {
    document.documentElement.classList.remove('project-file-dragging');
    preview?.remove();
    target?.classList.remove('terminal-file-drop-target');
    document.removeEventListener('pointermove', move, true);
    document.removeEventListener('pointerup', up, true);
    document.removeEventListener('pointercancel', cleanup, true);
    document.removeEventListener('keydown', key, true);
    window.removeEventListener('blur', cleanup);
  };
  const move = (next: PointerEvent) => {
    if (next.pointerId !== event.pointerId) return;
    if (!preview && Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY) < 5) return;
    next.preventDefault();
    if (!preview) {
      onDrag();
      document.documentElement.classList.add('project-file-dragging');
      preview = document.createElement('div');
      preview.className = 'project-file-drag-preview';
      preview.textContent = label;
      document.body.appendChild(preview);
    }
    preview.style.left = `${next.clientX + 12}px`;
    preview.style.top = `${next.clientY + 12}px`;
    const hovered = document.elementFromPoint(next.clientX, next.clientY)?.closest('.terminal-host') ?? null;
    if (hovered !== target) {
      target?.classList.remove('terminal-file-drop-target');
      target = hovered;
      target?.classList.add('terminal-file-drop-target');
    }
  };
  const up = (next: PointerEvent) => {
    if (next.pointerId !== event.pointerId) return;
    if (preview) {
      next.preventDefault();
      next.stopPropagation();
      const destination = document.elementFromPoint(next.clientX, next.clientY)?.closest('.terminal-host');
      destination?.dispatchEvent(new CustomEvent(PROJECT_FILE_DROP, { detail: path }));
    }
    cleanup();
  };
  const key = (next: KeyboardEvent) => {
    if (next.key === 'Escape') { next.preventDefault(); next.stopPropagation(); cleanup(); }
  };
  document.addEventListener('pointermove', move, { capture: true, passive: false });
  document.addEventListener('pointerup', up, true);
  document.addEventListener('pointercancel', cleanup, true);
  document.addEventListener('keydown', key, true);
  window.addEventListener('blur', cleanup);
  return cleanup;
}

export function fullProjectPath(root: string, path: string) {
  const separator = root.includes('\\') ? '\\' : '/';
  return root.replace(/[\\/]+$/, '') + separator + path.replace(/[\\/]/g, separator);
}

export function quoteTerminalPath(path: string, shellId: string) {
  // Control characters must never become terminal input or a submitted command.
  if (/[\x00-\x1f\x7f]/.test(path)) throw new Error('This path contains unsupported control characters.');
  if (shellId === 'cmd') return `"${path.replaceAll('"', '""')}"`;
  if (shellId === 'git-bash') return `'${path.replaceAll('\\', '/').replaceAll("'", "'\\''")}'`;
  return `'${path.replaceAll("'", "''")}'`;
}
