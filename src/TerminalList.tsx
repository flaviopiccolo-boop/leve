import { useEffect, useRef } from 'react';
import { Pencil, TerminalSquare, X } from 'lucide-react';

export type TerminalEntry = { id: string; name: string; shell: string };

function RenameTerminal({ name, onCommit, onCancel }: { name: string; onCommit: (name: string) => void; onCancel: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  const commit = () => {
    if (finished.current) return;
    finished.current = true;
    const value = input.current?.value.trim();
    if (value) onCommit(value); else onCancel();
  };
  return <input ref={input} className="terminal-name-input" aria-label="Terminal name" defaultValue={name} maxLength={100}
    onBlur={commit} onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Enter') { event.preventDefault(); commit(); }
      if (event.key === 'Escape') { event.preventDefault(); finished.current = true; onCancel(); }
    }} />;
}

export default function TerminalList({ entries, activeId, renamingId, onSelect, onStartRename, onRename, onCancelRename, onClose, onContextMenu }: {
  entries: TerminalEntry[];
  activeId: string;
  renamingId: string | null;
  onSelect: (id: string) => void;
  onStartRename: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onCancelRename: () => void;
  onClose: (id: string) => void;
  onContextMenu: (id: string, event: React.MouseEvent<HTMLElement>) => void;
}) {
  return <aside className="terminal-list" aria-label="Open terminals">
    <div className="terminal-list-heading">TERMINALS <span>{entries.length}</span></div>
    <div className="terminal-list-items">
      {entries.map((entry, index) => <div key={entry.id} className={`terminal-list-row${entry.id === activeId ? ' is-active' : ''}`}
        onContextMenu={event => { event.preventDefault(); onContextMenu(entry.id, event); }}>
        {renamingId === entry.id ? <RenameTerminal key={entry.id} name={entry.name}
          onCommit={name => onRename(entry.id, name)} onCancel={onCancelRename} /> : <>
          <button className="terminal-list-select" aria-label={`Select terminal ${index + 1}: ${entry.name}`} aria-pressed={entry.id === activeId}
            title={`${entry.name} · ${entry.shell}\nDouble-click or press F2 to rename`}
            onClick={() => onSelect(entry.id)} onDoubleClick={() => onStartRename(entry.id)}
            onKeyDown={event => {
              if (event.key === 'F2') { event.preventDefault(); onStartRename(entry.id); }
              if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
                event.preventDefault();
                const next = event.key === 'Home' ? 0 : event.key === 'End' ? entries.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length;
                const buttons = event.currentTarget.closest('.terminal-list-items')?.querySelectorAll<HTMLButtonElement>('.terminal-list-select');
                buttons?.[next]?.focus();
              }
            }}><TerminalSquare size={14} /><span className="terminal-list-number">{index + 1}</span><span className="terminal-list-name">{entry.name}</span></button>
          <div className="terminal-list-actions">
            <button aria-label={`Rename terminal ${index + 1}: ${entry.name}`} title="Rename terminal (F2)" onClick={() => onStartRename(entry.id)}><Pencil size={13} /></button>
            <button aria-label={`Close terminal ${index + 1}: ${entry.name}`} title="Close terminal" onClick={() => onClose(entry.id)}><X size={14} /></button>
          </div>
        </>}
      </div>)}
    </div>
  </aside>;
}
