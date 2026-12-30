import { useMemo, useState } from 'react';
import { PopupMenu } from 'flexlayout-react';
import { indentSizes } from './editorPreferences';
import { convertLineEndings, lineEndingLabel } from './lineEndings';
import { textEncoding, type TextEncoding } from './textEncoding';
import { workspaceMenuClassName } from './workspaceMenu';
import { fileName, languageName, native, type OpenFile } from './workspace';

export default function StatusBar({ root, recovery, checkpointTime, path, file, position, automaticIndentationLabel, busy, encodingDisabled, menuContainer, onChange, onReopen, onSaveAs }: {
  root: string | null; recovery: 'unavailable' | 'saved' | 'pending'; checkpointTime: string;
  path: string; file?: OpenFile; position: { line: number; col: number }; automaticIndentationLabel: string;
  busy: boolean; encodingDisabled: boolean; menuContainer: HTMLElement | null;
  onChange: (update: (file: OpenFile) => OpenFile) => void;
  onReopen: (path: string) => void; onSaveAs: (path: string, encoding: TextEncoding) => void;
}) {
  const [encodingMenu, setEncodingMenu] = useState<{ path: string; origin: HTMLButtonElement } | null>(null);
  const content = file?.content ?? '';
  const lineEnding = file?.lineEnding;
  const lineEndings = useMemo(() => lineEndingLabel(content, lineEnding), [content, lineEnding]);
  return <>
    <footer className="statusbar"><span className="status-indicator" />{native ? 'Local' : 'Web preview'}<span className="status-divider" /><span>{root ? fileName(root) : 'Demo project'}</span><div className="status-spacer" /><span title={checkpointTime ? `Last recovery checkpoint: ${checkpointTime}` : 'Preparing recovery'}>{`Recovery ${recovery}`}</span>{file?.image ? <span>Image · Read-only</span> : <>
      <span>Ln {position.line}, Col {position.col}</span>
      {file && <select className="status-select status-indentation" aria-label="File indentation" title="Change indentation for this tab" value={file.indentation ? `${file.indentation.indentStyle}:${file.indentation.indentSize}` : 'auto'} onChange={event => {
        const [style, value] = event.target.value.split(':');
        const size = Number(value);
        const indentation: OpenFile['indentation'] = (style === 'spaces' || style === 'tabs') && indentSizes.some(option => option === size)
          ? { indentStyle: style, indentSize: size, tabWidth: size } : undefined;
        onChange(file => ({ ...file, indentation }));
      }}>
        <option value="auto">{automaticIndentationLabel}</option>
        {indentSizes.map(size => <option key={`spaces:${size}`} value={`spaces:${size}`}>Spaces: {size}</option>)}
        {indentSizes.map(size => <option key={`tabs:${size}`} value={`tabs:${size}`}>Tabs: {size}</option>)}
      </select>}
      {file && <button className="status-select status-encoding" aria-label={`File encoding: ${textEncoding(content)}`} aria-haspopup="menu" aria-expanded={encodingMenu?.path === path} disabled={busy || encodingDisabled} onClick={event => {
        const origin = event.currentTarget;
        setEncodingMenu(current => current ? null : { path, origin });
      }}>{textEncoding(content)}</button>}
      {file && <select className="status-select" aria-label="Line endings" title="Change line endings for this file" value={lineEndings} disabled={busy} onChange={event => {
        const lineEnding = event.target.value;
        if (lineEnding !== 'LF' && lineEnding !== 'CRLF') return;
        onChange(file => ({ ...file, lineEnding, content: convertLineEndings(file.content, lineEnding) }));
      }}>
        {lineEndings !== 'LF' && lineEndings !== 'CRLF' && <option value={lineEndings} disabled>{lineEndings}</option>}
        <option value="LF">LF</option><option value="CRLF">CRLF</option>
      </select>}
      <span>{path ? languageName(path) : 'Leve'}</span>
    </>}</footer>
    {encodingMenu?.path === path && menuContainer && <PopupMenu
      anchor={{ x: encodingMenu.origin.getBoundingClientRect().left, y: encodingMenu.origin.getBoundingClientRect().top }}
      container={menuContainer} returnFocusTo={encodingMenu.origin} title="File encoding"
      classNameMapper={workspaceMenuClassName} onClose={() => setEncodingMenu(null)}
      items={[
        { key: 'reopen', label: 'Reopen from disk', onSelect: () => onReopen(encodingMenu.path) },
        { type: 'divider', key: 'encoding-options' },
        { key: 'utf8', label: 'Save as UTF-8', onSelect: () => onSaveAs(encodingMenu.path, 'UTF-8') },
        { key: 'utf8-bom', label: 'Save as UTF-8 with BOM', onSelect: () => onSaveAs(encodingMenu.path, 'UTF-8 with BOM') },
      ]}
    />}
  </>;
}
