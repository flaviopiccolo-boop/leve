import { Folder, FolderOpen } from 'lucide-react';
import { sameProject } from './projects';
import { fileName } from './workspace';

export default function ProjectMenu({ projects, root, onOpen, onClose }: {
  projects: string[]; root: string | null;
  /** Without a path, lets the user browse for a folder. */
  onOpen: (path?: string) => void;
  onClose: (restoreFocus: boolean) => void;
}) {
  return <div className="project-menu-backdrop" onClick={() => onClose(true)}>
    <div id="project-menu" className="project-menu" role="menu" aria-label="Recent projects" onClick={event => event.stopPropagation()} onKeyDown={event => {
      const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
      }
      if (event.key === 'Tab') onClose(false);
    }}>
      <div className="terminal-menu-heading">RECENT PROJECTS</div>
      {!projects.length && <p>No recent projects yet.</p>}
      {projects.map((path, index) => <button autoFocus={index === 0} role="menuitem" key={path} title={path} onClick={() => onOpen(path)}><Folder size={15} /><span><strong>{fileName(path)}</strong><small>{path}</small></span>{root && sameProject(path, root) && <small className="project-current">Current</small>}</button>)}
      <button autoFocus={!projects.length} className="project-browse" role="menuitem" onClick={() => onOpen()}><FolderOpen size={15} /><span>Open another folder…</span></button>
    </div>
  </div>;
}
