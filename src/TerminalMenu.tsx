import { TerminalSquare } from 'lucide-react';
import type { ShellProfile } from './shells';
import { native } from './workspace';

export default function TerminalMenu({ position, profiles, hasProject, onSelect, onClose }: {
  position: { left: number; top: number }; profiles: ShellProfile[]; hasProject: boolean;
  onSelect: (shellId: string) => void; onClose: () => void;
}) {
  return <div className="terminal-menu-backdrop" onClick={onClose} onKeyDown={event => { if (event.key === 'Escape') onClose(); }}>
    <div className="terminal-menu" role="menu" aria-label="New terminal" style={position} onClick={event => event.stopPropagation()}>
      <div className="terminal-menu-heading">NEW TERMINAL</div>
      {profiles.map((profile, index) => <button autoFocus={index === 0} role="menuitem" key={profile.id} disabled={!profile.available} onClick={() => onSelect(profile.id)}><TerminalSquare size={15} /><span>{profile.name}</span>{!profile.available && <small>Not installed</small>}</button>)}
      <p>{!native ? 'Preview only. Run real shells in the desktop app.' : !hasProject ? 'Starts immediately in your home folder.' : 'Starts immediately in your project folder.'}</p>
    </div>
  </div>;
}
