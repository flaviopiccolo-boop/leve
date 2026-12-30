import type { RefObject } from 'react';
import { PopupMenu } from 'flexlayout-react';
import { Check, ChevronDown, Code2, Folder, FolderOpen, LayoutTemplate, PanelLeft, PanelLeftClose, Settings2 } from 'lucide-react';
import { panelIds, panelTabs, type PanelId } from './dockPanels';
import type { IndentStyle } from './editorPreferences';
import type { SettingsSection } from './SettingsDialog';
import { workspaceMenuClassName } from './workspaceMenu';
import WindowControls from './WindowControls';
import { fileName, native } from './workspace';

const titleMenuNames = ['File', 'Edit', 'View', 'Settings'] as const;
type TitleMenuName = (typeof titleMenuNames)[number];
export type OpenTitleMenu = { name: TitleMenuName; origin: HTMLButtonElement };

export default function TitleBar({ root, inert, openMenu, onMenuChange, sidebarShown, onToggleSidebar, projectPicker, projectMenuOpen, projectPickerDisabled, onToggleProjectMenu, onOpenSettings, report }: {
  root: string | null; inert: boolean;
  openMenu?: TitleMenuName; onMenuChange: (update: (current: OpenTitleMenu | null) => OpenTitleMenu | null) => void;
  sidebarShown: boolean; onToggleSidebar: () => void;
  projectPicker: RefObject<HTMLButtonElement | null>; projectMenuOpen: boolean; projectPickerDisabled: boolean; onToggleProjectMenu: () => void;
  onOpenSettings: () => void; report: (message: string) => void;
}) {
  return <header className={native ? 'titlebar desktop-titlebar' : 'titlebar'} inert={inert} data-tauri-drag-region={native ? '' : undefined}>
    <div className="titlebar-start" data-tauri-drag-region={native ? '' : undefined}>
      <div className="app-name"><Code2 size={16} aria-hidden="true" /><strong>leve</strong></div>
      <nav className="titlebar-menus" aria-label="Application menus" data-tauri-drag-region="false">
        {titleMenuNames.map(name => <button key={name} data-tauri-drag-region="false" aria-label={name === 'Settings' ? 'Settings menu' : undefined} aria-haspopup="menu" aria-expanded={openMenu === name}
          onPointerEnter={event => {
            if (event.pointerType !== 'mouse') return;
            const origin = event.currentTarget;
            onMenuChange(current => current && current.name !== name ? { name, origin } : current);
          }}
          onPointerDown={event => {
            // Let the trigger handle this click before PopupMenu dismisses outside presses.
            if (openMenu) event.stopPropagation();
          }}
          onClick={event => {
            const origin = event.currentTarget;
            onMenuChange(current => current?.name === name ? null : { name, origin });
          }}>{name}</button>)}
      </nav>
      <button className="sidebar-toggle" data-tauri-drag-region="false" type="button"
        aria-label={sidebarShown ? 'Hide sidebar' : 'Show sidebar'} title={sidebarShown ? 'Hide sidebar' : 'Show sidebar'}
        aria-expanded={sidebarShown} onClick={onToggleSidebar}>
        {sidebarShown ? <PanelLeftClose size={16} /> : <PanelLeft size={16} />}
      </button>
    </div>
    <button ref={projectPicker} className="project-picker" data-tauri-drag-region="false" title={root || 'Switch project'} aria-haspopup="menu" aria-expanded={projectMenuOpen} aria-controls={projectMenuOpen ? 'project-menu' : undefined} disabled={projectPickerDisabled} onClick={onToggleProjectMenu}><Folder size={13} /><span>{root ? fileName(root) : 'No folder open'}</span><ChevronDown size={12} /></button>
    <div className="titlebar-actions" data-tauri-drag-region="false">
      <button className="icon-button" title="Open settings" onClick={onOpenSettings}><Settings2 size={16} /></button>
      {native && <WindowControls report={report} />}
    </div>
  </header>;
}

export function TitleMenu({ menu, container, onClose, canSave, canSaveAll, canSaveAs, canConvertIndentation, onOpenFolder, onRecentProjects, onSave, onSaveAll, onSaveAs, onSaveCopyAs, onConvertIndentation, onOpenSettings, onRestoreWorkspace, isShown, onTogglePanel, terminalShown, onToggleTerminal }: {
  menu: OpenTitleMenu; container: HTMLElement; onClose: () => void;
  canSave: boolean; canSaveAll: boolean; canSaveAs: boolean; canConvertIndentation: boolean;
  onOpenFolder: () => void; onRecentProjects: () => void;
  onSave: () => void; onSaveAll: () => void; onSaveAs: () => void; onSaveCopyAs: () => void;
  onConvertIndentation: (style: IndentStyle) => void; onOpenSettings: (section: SettingsSection) => void;
  onRestoreWorkspace: () => void; isShown: (id: PanelId) => boolean; onTogglePanel: (id: PanelId) => void;
  terminalShown: boolean; onToggleTerminal: (origin: HTMLElement) => void;
}) {
  return <PopupMenu
    anchor={{ x: menu.origin.getBoundingClientRect().left, y: menu.origin.getBoundingClientRect().bottom }}
    container={container} returnFocusTo={menu.origin} title={menu.name}
    classNameMapper={workspaceMenuClassName}
    onClose={onClose}
    items={menu.name === 'File' ? [
      { key: 'open', label: 'Open folder…', icon: <FolderOpen size={14} />, onSelect: onOpenFolder },
      { key: 'recent', label: 'Recent projects…', icon: <Folder size={14} />, onSelect: () => requestAnimationFrame(() => onRecentProjects()) },
      { type: 'divider', key: 'files' },
      { key: 'save', label: 'Save file', disabled: !canSave, onSelect: onSave },
      { key: 'save-all', label: 'Save All', disabled: !canSaveAll, onSelect: onSaveAll },
      { key: 'save-as', label: 'Save As…', disabled: !canSaveAs, onSelect: onSaveAs },
      { key: 'save-copy-as', label: 'Save a Copy As…', disabled: !canSaveAs, onSelect: onSaveCopyAs },
    ] : menu.name === 'Edit' ? [
      { key: 'indent-spaces', label: 'Convert Indentation to Spaces', disabled: !canConvertIndentation, onSelect: () => onConvertIndentation('spaces') },
      { key: 'indent-tabs', label: 'Convert Indentation to Tabs', disabled: !canConvertIndentation, onSelect: () => onConvertIndentation('tabs') },
    ] : menu.name === 'Settings' ? [
      { key: 'settings', label: 'Open Settings…', icon: <Settings2 size={14} />, onSelect: () => requestAnimationFrame(() => onOpenSettings('appearance')) },
      { key: 'editor-settings', label: 'Editor Settings…', onSelect: () => requestAnimationFrame(() => onOpenSettings('editor')) },
      { key: 'shortcuts', label: 'Keyboard Shortcuts…', onSelect: () => requestAnimationFrame(() => onOpenSettings('shortcuts')) },
    ] : [
      { key: 'restore', label: 'Restore workspace', icon: <LayoutTemplate size={14} />, onSelect: onRestoreWorkspace },
      { type: 'divider', key: 'panels' },
      ...panelIds.map(id => {
        const shown = isShown(id);
        return { key: id, label: `${shown ? 'Hide' : 'Show'} ${panelTabs[id].name}`, icon: <Check size={14} visibility={shown ? 'visible' : 'hidden'} />, onSelect: () => onTogglePanel(id) };
      }),
      { key: 'terminal', label: `${terminalShown ? 'Hide' : 'Show'} Terminal`, icon: <Check size={14} visibility={terminalShown ? 'visible' : 'hidden'} />, onSelect: () => onToggleTerminal(menu.origin) },
    ]}
  />;
}
