import { Blocks, Code2, FileCode2, FolderOpen } from 'lucide-react';
import { version } from '../package.json';
import { native } from './workspace';

export default function Welcome({ demoAvailable, onOpenFolder, onExploreDemo }: {
  demoAvailable: boolean; onOpenFolder: () => void; onExploreDemo: () => void;
}) {
  return <div className="welcome panel-scroll"><div className="welcome-content">
    <div className="brand-mark"><Code2 size={36} strokeWidth={1.4} /></div>
    <div className="eyebrow">LESS DISTRACTION. MORE CODE.</div><h1>Room to create.</h1>
    <p>Your code at the center.<br />Your tools, wherever you need them.</p>
    <div className="welcome-actions"><button className="button primary" onClick={onOpenFolder}><FolderOpen size={16} /> Open folder <kbd>Local</kbd></button>
    <button className="button secondary" onClick={onExploreDemo} disabled={!demoAvailable}><FileCode2 size={16} /> Explore demo</button></div>
    <div className="welcome-hints"><div><span>Find file</span><kbd>Ctrl P</kbd></div><div><span>Save file</span><kbd>Ctrl S</kbd></div><div><span>New terminal</span><kbd>Ctrl `</kbd></div></div>
    <div className="layout-tip"><Blocks size={16} /><span>Drag tabs to rearrange your workspace.</span></div>
  </div><span className="welcome-version">{native ? `LEVE EDITOR · V${version}` : 'LEVE EDITOR · WEB PREVIEW'}</span></div>;
}
