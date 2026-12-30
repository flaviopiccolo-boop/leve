import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Actions, DockLocation, Layout, Model, PopupMenu, TabNode, type Action } from 'flexlayout-react';
import { Files, GitBranch, Plus, Search, Settings2, TerminalSquare, X } from 'lucide-react';
import { confirm as confirmDialog } from '@tauri-apps/plugin-dialog';
import { invoke } from '@tauri-apps/api/core';
import { loadShells, previewShells, type ShellProfile } from './shells';
import { loadProjects, rememberProject, sameProject } from './projects';
import { version } from '../package.json';
import Explorer, { FileDialog, type FileDialogOperation } from './Explorer';
import { loadExplorerPreferences, saveExplorerPreferences } from './explorerPreferences';
import { loadEditorPreferences, saveEditorPreferences } from './editorPreferences';
import { resolveIndentation, useEditorConfigs } from './editorConfig';
import { applyTextChanges, preferredLineEnding } from './lineEndings';
import { loadMinimapEnabled, loadMinimapLines, saveMinimapEnabled, saveMinimapLines } from './minimapPreferences';
import { defaultLanguageOptions, loadLanguageProjects, saveLanguageProjects } from './languagePreferences';
import { useFileDrop } from './fileDrop';
import { useFileSaving } from './fileSaving';
import { fileTab, initialLayout, loadLayout, saveLayout, selectedFile } from './layout';
import { useRecovery, type WorkspaceState } from './recovery';
import SearchPanel, { useFileSearch, type SearchMode } from './SearchPanel';
import ImagePreview from './ImagePreview';
import { gitDecorations, GitCommitView, GitDiff, GitPanel, useGitStatus, type GitChange, type GitCommitSelection } from './Git';
import Problems from './Problems';
import ProjectMenu from './ProjectMenu';
import StatusBar from './StatusBar';
import TerminalList from './TerminalList';
import TerminalMenu from './TerminalMenu';
import TitleBar, { TitleMenu, type OpenTitleMenu } from './TitleBar';
import Welcome from './Welcome';
import { workspaceMenuClassName } from './workspaceMenu';
import SettingsDialog, { type SettingsSection } from './SettingsDialog';
import { dockPanel, documentTabset, getTab, hidePanels, isPanelShown, navigationPanelIds, panelIds, panelTabs, restorePanelSizes, revealTab, tabsetOf, terminalTabs, terminalTabset, type PanelId } from './dockPanels';
import { LanguageWorkspace, languageFeature, languageId, type Definition, type LanguageFeature, type Problem } from './language';
import type { EditorHandle, EditorJump } from './Editor';
import { activateWorkspace, fileName, isAbsolutePath, isImagePath, mutateEntry, native, pickWorkspace, readFile, saveFileAs, withinEntry, type OpenFile } from './workspace';

const Editor = lazy(() => import('./Editor'));
const Terminal = lazy(() => import('./Terminal'));

export default function App() {
  const [model, setModel] = useState(loadLayout);
  const modelRef = useRef(model); modelRef.current = model;
  const [root, setRoot] = useState<string | null>(null);
  const [enabledLanguageProjects, setEnabledLanguageProjects] = useState(loadLanguageProjects);
  const [problemsByFile, setProblemsByFile] = useState<Record<string, Problem[]>>({});
  const [fileOperation, setFileOperation] = useState<FileDialogOperation | null>(null);
  const fileOperationFocus = useRef<HTMLElement | null>(null);
  const [fileError, setFileError] = useState('');
  const [fileBusy, setFileBusy] = useState(false);
  const fileBusyRef = useRef(false);
  const [reveal, setReveal] = useState('');
  const [files, setFiles] = useState<Record<string, OpenFile>>({});
  const filesRef = useRef(files); filesRef.current = files;
  const [refresh, setRefresh] = useState(0);
  const [gitRevision, setGitRevision] = useState(0);
  const [branchOperation, setBranchOperation] = useState<'switch' | 'pull' | null>(null);
  const switchingBranch = branchOperation !== null;
  const branchBusy = useRef(false);
  const [notice, setNotice] = useState<{ message: string; persistent: boolean } | null>(null);
  const [settings, setSettings] = useState<SettingsSection | null>(null);
  const [explorerPreferences, setExplorerPreferences] = useState(loadExplorerPreferences);
  useEffect(() => saveExplorerPreferences(explorerPreferences), [explorerPreferences]);
  const [editorPreferences, setEditorPreferences] = useState(loadEditorPreferences);
  useEffect(() => saveEditorPreferences(editorPreferences), [editorPreferences]);
  const [minimapLines, setMinimapLines] = useState(loadMinimapLines);
  useEffect(() => saveMinimapLines(minimapLines), [minimapLines]);
  const [minimapEnabled, setMinimapEnabled] = useState(loadMinimapEnabled);
  useEffect(() => saveMinimapEnabled(minimapEnabled), [minimapEnabled]);
  const [projects, setProjects] = useState(loadProjects);
  const [projectMenu, setProjectMenu] = useState(false);
  const [titleMenu, setTitleMenu] = useState<OpenTitleMenu | null>(null);
  const activeEditor = useRef<EditorHandle | null>(null);
  const appShell = useRef<HTMLDivElement>(null);
  const [switchingProject, setSwitchingProject] = useState(false);
  const projectPicker = useRef<HTMLButtonElement>(null);
  const [profiles, setProfiles] = useState<ShellProfile[]>(native ? [] : previewShells);
  const [terminalMenu, setTerminalMenu] = useState<{ left: number; top: number } | null>(null);
  const [renamingTerminal, setRenamingTerminal] = useState<string | null>(null);
  const [tabMenu, setTabMenu] = useState<{ tab: TabNode; anchor: { x: number; y: number } | HTMLElement; origin: HTMLElement } | null>(null);
  const [searchMode, setSearchMode] = useState<SearchMode>('files');
  const [jump, setJump] = useState<EditorJump | null>(null);
  const [position, setPosition] = useState({ line: 1, col: 1 });
  const [activeFile, setActiveFile] = useState('');
  const activeDocument = Object.hasOwn(files, activeFile) ? files[activeFile] : undefined;
  const activeImage = activeDocument?.image === true;
  const [layoutVersion, setLayoutVersion] = useState(0);
  const opening = useRef(new Set<string>());
  const saving = useRef(new Set<string>());
  const generation = useRef(0);

  const notify = useCallback((message: string, persistent = false) => setNotice({ message, persistent }), []);
  const remember = useCallback((path: string) => {
    try { setProjects(rememberProject(path)); }
    catch { notify('The project opened, but its history could not be saved.'); }
  }, [notify]);
  const onRestore = useCallback((restored: WorkspaceState) => {
    setRoot(restored.root); setFiles(restored.files); setModel(restored.model); setActiveFile(restored.activeFile);
    setRefresh(value => value + 1);
  }, []);
  const recovery = useRecovery({ root, files, model, activeFile, layoutVersion, filesRef, fileBusyRef, onRestore, remember, notify });
  const { sessionReady, recoveryBlocked, recoveryWarning, recoveryError, recoveryLocked, checkpointTime, closing, checkpoint, recoverSession } = recovery;
  const { fileSearch, clearMatches, clearSearch } = useFileSearch(refresh, notify);
  const localRoot = native && root && !recoveryBlocked ? root : null;
  const editorConfigs = useEditorConfigs(editorPreferences.useEditorConfig ? localRoot : null, JSON.stringify(Object.values(files).filter(file => !file.image).map(file => file.path)), `${refresh}:${gitRevision}`);
  const activeIndentation = resolveIndentation(editorPreferences, editorConfigs?.get(activeFile));
  const automaticIndentationLabel = `Auto · ${activeIndentation.indentStyle === 'tabs' ? 'Tabs' : 'Spaces'}: ${activeIndentation.indentSize}`;
  const refreshGit = useCallback(() => setGitRevision(value => value + 1), []);
  const gitProps = {
    root: localRoot,
    refresh: `${refresh}:${gitRevision}`,
    onRefresh: refreshGit,
  };
  const gitResult = useGitStatus(localRoot, gitProps.refresh);
  const decorations = useMemo(() => gitDecorations(gitResult?.data?.flatMap(repo => repo.changes)), [gitResult?.data]);
  useEffect(() => {
    if (!localRoot) return;
    window.addEventListener('focus', refreshGit);
    return () => window.removeEventListener('focus', refreshGit);
  }, [localRoot, refreshGit]);
  const languageOptions = enabledLanguageProjects.find(item => localRoot && sameProject(item.path, localRoot))?.options ?? defaultLanguageOptions;
  const languageWorkspace = useMemo(() => localRoot ? new LanguageWorkspace(localRoot, notify) : null, [localRoot, notify]);
  useEffect(() => () => languageWorkspace?.close(), [languageWorkspace]);
  useEffect(() => {
    if (!languageOptions.python) languageWorkspace?.stop('python');
    if (!languageOptions.typescript && !languageOptions.javascript) languageWorkspace?.stop('typescript');
  }, [languageOptions, languageWorkspace]);

  const toggleLanguageSupport = (feature: LanguageFeature, enabled: boolean) => {
    if (!root) return;
    const next = enabledLanguageProjects.filter(item => !sameProject(item.path, root));
    next.push({ path: root, options: { ...languageOptions, [feature]: enabled } });
    setEnabledLanguageProjects(next);
    saveLanguageProjects(next);
  };
  const reportProblems = useCallback((path: string, issues: Problem[]) => {
    setProblemsByFile(previous => {
      if (issues.length) return { ...previous, [path]: issues };
      if (!Object.hasOwn(previous, path)) return previous;
      const next = { ...previous };
      delete next[path];
      return next;
    });
  }, []);
  const problemsFile = !activeImage && Object.hasOwn(files, activeFile) ? activeFile : '';
  const problems = useMemo(() => (problemsByFile[problemsFile] ?? [])
    .filter(problem => {
      if (problem.source === 'ESLint') return languageOptions.eslint;
      const feature = languageFeature(languageId(problem.path));
      return feature !== null && languageOptions[feature];
    })
    .sort((a, b) => a.line - b.line || a.column - b.column),
  [problemsByFile, problemsFile, languageOptions]);
  useEffect(() => {
    let active = true;
    void loadShells().then(items => { if (active) setProfiles(items); }).catch(error => { if (active) notify(`Could not detect shells: ${String(error)}`); });
    return () => { active = false; };
  }, [notify]);
  useEffect(() => { if (notice && !notice.persistent) { const timer = setTimeout(() => setNotice(null), 6500); return () => clearTimeout(timer); } }, [notice]);

  const openFile = useCallback(async (path: string) => {
    if (fileBusyRef.current) return;
    if (recoveryBlocked) { notify('Reopen the project before opening additional files.'); return; }
    const id = `file:${crypto.randomUUID()}`;
    const existing = fileTab(model, path);
    if (existing) { revealTab(model, existing); setActiveFile(path); return; }
    if (opening.current.has(path)) return;
    opening.current.add(path);
    const currentGeneration = generation.current;
    try {
      const name = fileName(path);
      const image = isImagePath(path);
      const content = image ? '' : await readFile(path);
      if (generation.current !== currentGeneration) return;
      const file: OpenFile = { path, name, content, saved: content, ...(image ? { image: true } : {}) };
      setFiles(previous => ({ ...previous, [path]: file }));
      const target = documentTabset(model);
      if (target) {
        model.doAction(Actions.addNode({ type: 'tab', id, name, component: 'file', config: { path } }, target.getId(), DockLocation.CENTER, -1));
        const opened = getTab(model, id);
        if (opened && !isPanelShown(model, opened)) revealTab(model, opened);
      }
      setActiveFile(path);
    } catch (error) { notify(`Could not open file: ${String(error)}`); }
    finally { opening.current.delete(path); }
  }, [model, notify, recoveryBlocked]);

  useFileDrop(async paths => {
    if (!sessionReady || switchingProject || branchBusy.current || fileBusyRef.current || recoveryLocked) return;
    const currentGeneration = generation.current;
    for (const dropped of paths) {
      if (generation.current !== currentGeneration) break;
      try {
        const path = await invoke<string>('prepare_dropped_file', { path: dropped });
        if (generation.current !== currentGeneration) break;
        await openFile(path);
      } catch (error) { notify(`Could not open dropped file: ${String(error)}`); }
    }
  }, notify);

  const openLocation = async (path: string, line: number, column: number) => {
    const currentGeneration = generation.current;
    await openFile(path);
    if (generation.current !== currentGeneration) return;
    setJump({ path, line, column, token: crypto.randomUUID() });
  };
  const goToDefinition = async (definition: Definition) => {
    if (!languageWorkspace) return;
    const currentGeneration = generation.current;
    const path = await languageWorkspace.resolve(definition.uri);
    if (generation.current === currentGeneration) await openLocation(path, definition.line + 1, definition.character + 1);
  };
  const showPanel = (id: PanelId) => dockPanel(model, getTab(model, id) ?? panelTabs[id]);

  const { saveFile, canSaveAll, saveAll, reopenTextFile, externalChanges, bufferVersions, diskVersions, remountEditors, resetVersions } = useFileSaving({
    root, files, filesRef, setFiles, saving, generation, fileBusy, setFileBusy, fileBusyRef,
    sessionReady, recoveryBlocked, switchingProject, closing, onReopen: () => setJump(null), refreshGit, notify,
  });

  const canSaveAs = !!activeFile && !activeImage && !recoveryBlocked && !switchingProject && !closing;
  const openSaveAs = (path = activeFile, kind: 'saveAs' | 'saveCopyAs' = 'saveAs') => {
    const file = Object.hasOwn(filesRef.current, path) ? filesRef.current[path] : undefined;
    if (!file || file.image || recoveryBlocked || switchingProject || closing || fileOperation || fileBusyRef.current) return;
    fileOperationFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setFileError('');
    setFileOperation({ kind, path });
  };

  const applySaveAs = async (source: string, target: string, copy: boolean) => {
    const file = Object.hasOwn(filesRef.current, source) ? filesRef.current[source] : undefined;
    const tab = fileTab(model, source);
    if (!file || file.image || !tab) throw new Error('The source file is no longer open.');
    if (isImagePath(target)) throw new Error('Choose a text file extension.');
    if (Object.keys(filesRef.current).some(path => path.toLowerCase() === target.toLowerCase())) {
      throw new Error('Choose a destination that is not already open.');
    }
    const result = await saveFileAs(target, file.content, root);
    if (result.status === 'exists') {
      const message = `Replace ${target}?`;
      const accepted = native ? await confirmDialog(message, { title: 'Replace file', kind: 'warning' }) : window.confirm(message);
      if (!accepted) return;
      await saveFileAs(target, file.content, root, result.expected);
    }
    setRefresh(value => value + 1);
    setFileOperation(null);
    if (copy) {
      notify(`Copy saved as ${target}${root ? '.' : ' in this demo session.'}`);
      requestAnimationFrame(() => fileOperationFocus.current?.focus());
      return;
    }
    const name = fileName(target);
    const updated = { ...filesRef.current, [target]: { ...file, path: target, name, saved: file.content } };
    delete updated[source];
    filesRef.current = updated;
    setFiles(updated);
    model.doAction(Actions.updateNodeAttributes(tab.getId(), { name, config: { path: target } }));
    setActiveFile(target);
    setJump(null);
    setReveal(target);
    notify(`${name} saved${root ? '.' : ' only in this demo session.'}`);
  };

  const updateGitWorktree = async (repo: string, operation: 'switch' | 'pull', run: (root: string) => Promise<unknown>) => {
    if (!localRoot || switchingProject || closing || fileBusyRef.current || saving.current.size || opening.current.size) {
      throw new Error('Wait for pending project or file operations to finish, then try again.');
    }
    if (Object.values(filesRef.current).some(file => file.content !== file.saved)) {
      throw new Error(operation === 'pull' ? 'Save your open edits before pulling.' : 'Save your open edits before switching branches.');
    }
    fileBusyRef.current = true;
    branchBusy.current = true;
    setBranchOperation(operation);
    try {
      try {
        await run(localRoot);
      } finally {
        // A Git hook may fail after the working tree has already changed.
        const affected = Object.values(filesRef.current).filter(file => !repo || withinEntry(file.path, repo));
        const reloaded = await Promise.all(affected.map(async file => {
          if (file.image) return { file, content: file.content };
          try { return { file, content: await readFile(file.path) }; }
          catch { return { file, content: null }; }
        }));
        const updated = { ...filesRef.current };
        const remount: string[] = [];
        const closed: string[] = [];
        for (const { file, content } of reloaded) {
          const current = Object.hasOwn(updated, file.path) ? updated[file.path] : undefined;
          if (!current || current.content !== current.saved) continue;
          if (content === null) {
            delete updated[file.path];
            closed.push(file.path);
          } else if (file.image || content !== file.content) {
            updated[file.path] = { ...current, content, saved: content, lineEnding: undefined };
            remount.push(file.path);
          }
        }
        filesRef.current = updated;
        setFiles(updated);
        remountEditors(remount);
        for (const path of closed) {
          const tab = fileTab(model, path);
          if (tab) model.doAction(Actions.deleteTab(tab.getId()));
        }
        setJump(null);
        clearMatches();
        setRefresh(value => value + 1);
        if (closed.length) notify(`Closed ${closed.length} file tab(s) that could not be reopened after the Git operation.`);
      }
    } finally {
      branchBusy.current = false;
      fileBusyRef.current = false;
      setBranchOperation(null);
    }
  };

  const applyFileOperation = async (name: string) => {
    if (!fileOperation || fileBusyRef.current) return;
    if (saving.current.size || opening.current.size) { setFileError('Wait for pending file operations to finish, then try again.'); return; }
    fileBusyRef.current = true; setFileBusy(true); setFileError('');
    try {
      if ('path' in fileOperation) {
        await applySaveAs(fileOperation.path, name.replaceAll('\\', '/'), fileOperation.kind === 'saveCopyAs');
        return;
      }
      const target = await mutateEntry(fileOperation, name, root);
      generation.current += 1;
      if ('entry' in fileOperation) {
        const source = fileOperation.entry.path;
        const updated = { ...filesRef.current };
        const affected = Object.keys(updated).filter(path => withinEntry(path, source));
        for (const path of affected) {
          const tab = fileTab(model, path);
          const file = updated[path]; delete updated[path];
          if (fileOperation.kind === 'rename') {
            const renamed = target + path.slice(source.length);
            updated[renamed] = { ...file, path: renamed, name: fileName(renamed) };
            if (tab) model.doAction(Actions.updateNodeAttributes(tab.getId(), { name: fileName(renamed), config: { path: renamed } }));
          } else if (tab) model.doAction(Actions.deleteTab(tab.getId()));
        }
        filesRef.current = updated; setFiles(updated);
        if (fileOperation.kind === 'rename' && withinEntry(activeFile, source)) setActiveFile(target + activeFile.slice(source.length));
      }
      clearSearch(); setRefresh(value => value + 1); setReveal(target);
      setFileOperation(null);
      notify(fileOperation.kind === 'delete' ? native ? 'Moved to the Recycle Bin.' : 'Deleted from the demo project.' : fileOperation.kind === 'rename' ? 'Renamed. Unsaved edits were preserved.' : 'Created.');
      if (fileOperation.kind === 'file') {
        fileBusyRef.current = false;
        await openFile(target);
      }
    } catch (error) { setFileError(String(error)); setRefresh(value => value + 1); }
    finally { fileBusyRef.current = false; setFileBusy(false); }
  };

  const canDiscard = async () => {
    if (!Object.values(filesRef.current).some(file => file.content !== file.saved)) return true;
    const message = 'You have unsaved changes. Discard them?';
    return native ? confirmDialog(message, { title: 'Unsaved changes', kind: 'warning' }) : window.confirm(message);
  };

  const openFolder = async (recentPath?: string) => {
    if (fileBusyRef.current) return;
    setProjectMenu(false);
    if (switchingProject) return;
    if (recentPath && root && sameProject(recentPath, root) && !recoveryBlocked) return;
    if (!native) { notify('The preview uses demo files. Open the desktop app to select a real folder.'); return; }
    setSwitchingProject(true);
    try {
      const selectedPath = recentPath ?? await pickWorkspace();
      if (!selectedPath || !await canDiscard()) return;
      if (recoveryLocked && !await confirmDialog('Replace the unreadable recovery snapshot with a new session?', { title: 'Start a new session', kind: 'warning' })) return;
      const selected = await activateWorkspace(selectedPath);
      remember(selected);
      generation.current += 1;
      setRoot(selected); setFiles({}); setActiveFile(''); setProblemsByFile({}); clearSearch();
      resetVersions();
      recovery.resetRecovery();
      setModel(Model.fromJson(initialLayout())); setRefresh(value => value + 1);
    } catch (error) { notify(`Could not open project: ${String(error)}`); }
    finally { setSwitchingProject(false); projectPicker.current?.focus(); }
  };

  const addTerminal = (shellId = 'powershell') => {
    if (recoveryBlocked) { notify('Reopen the project before creating a terminal.'); return; }
    const profile = profiles.find(item => item.id === shellId);
    if (!profile?.available) { notify('This terminal is not installed or is still being detected.'); return; }
    const id = `terminal-${crypto.randomUUID()}`;
    dockPanel(model, { type: 'tab', id, name: profile.name, component: 'terminal', config: { shellId } });
    setTerminalMenu(null);
  };

  const showTerminalMenu = (anchor: HTMLElement) => {
    const rect = anchor.getBoundingClientRect();
    setTerminalMenu({ left: Math.max(8, Math.min(rect.left, window.innerWidth - 268)), top: rect.bottom + 240 < window.innerHeight ? rect.bottom + 4 : Math.max(8, rect.top - 240) });
    void loadShells().then(setProfiles).catch(error => notify(`Could not detect shells: ${String(error)}`));
  };
  const openTerminalMenu = (event: MouseEvent<HTMLButtonElement>) => showTerminalMenu(event.currentTarget);

  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (settings || fileOperation || branchBusy.current) return;
      if (event.key === 'Escape') { setTerminalMenu(null); setProjectMenu(false); if (projectMenu) projectPicker.current?.focus(); }
      if (event.target instanceof Element && event.target.closest('.terminal-shell') && event.key !== '`') return;
      if (!(event.ctrlKey || event.metaKey)) return;
      if (event.key.toLowerCase() === 's') {
        if (event.altKey) return;
        event.preventDefault();
        if (event.shiftKey) openSaveAs();
        else if (activeFile && !activeImage) void saveFile(activeFile);
      }
      if (event.key.toLowerCase() === 'p') {
        setSearchMode('files');
        event.preventDefault(); showPanel('search');
        setTimeout(() => document.getElementById('file-search')?.focus(), 0);
      }
      if (event.shiftKey && event.key.toLowerCase() === 'f') {
        event.preventDefault(); setSearchMode('contents'); showPanel('search');
        setTimeout(() => document.getElementById('content-search')?.focus(), 0);
      }
      if (event.shiftKey && event.key.toLowerCase() === 'm') {
        event.preventDefault();
        showPanel('problems');
      }
      if (event.key === '`') { event.preventDefault(); addTerminal(); }
    };
    const handleSaveAll = (event: KeyboardEvent) => {
      if (event.target instanceof Element && event.target.closest('.terminal-shell')) return;
      if (settings || fileOperation || !(event.ctrlKey || event.metaKey) || !event.altKey || event.shiftKey || event.getModifierState('AltGraph') || event.key.toLowerCase() !== 's') return;
      event.preventDefault();
      event.stopPropagation();
      void saveAll();
    };
    window.addEventListener('keydown', handleSaveAll, true);
    window.addEventListener('keydown', handle);
    return () => {
      window.removeEventListener('keydown', handleSaveAll, true);
      window.removeEventListener('keydown', handle);
    };
  });

  const onAction = (action: Action) => {
    if (branchBusy.current) return undefined;
    if (action.type !== Actions.DELETE_TAB) return action;
    if (fileBusyRef.current) return undefined;
    const tab = model.getNodeById(action.data.node);
    if (!(tab instanceof TabNode) || !tab.isCloseable()) return undefined;
    const path = tab.getConfig()?.path;
    const forgetFile = () => {
      if (path) setFiles(previous => { const next = { ...previous }; delete next[path]; return next; });
    };
    const file = filesRef.current[path];
    if (file && file.content !== file.saved) {
      const message = `Discard changes to ${file.name}?`;
      void (native ? confirmDialog(message, { title: 'Close file', kind: 'warning' }) : Promise.resolve(window.confirm(message))).then(accepted => {
        if (accepted && modelRef.current === model && model.getNodeById(tab.getId()) === tab) {
          model.doAction(action);
          forgetFile();
        }
      });
      return undefined;
    }
    forgetFile();
    return action;
  };

  const closeTab = (tab: TabNode) => {
    const action = onAction(Actions.deleteTab(tab.getId()));
    if (action) model.doAction(action);
  };

  const selectTerminal = (id: string, rename = false) => {
    const tab = getTab(model, id);
    if (!tab || tab.getComponent() !== 'terminal') return;
    dockPanel(model, tab);
    if (rename) setRenamingTerminal(id);
    else {
      setRenamingTerminal(null);
      requestAnimationFrame(() => {
        const pane = appShell.current?.querySelector<HTMLElement>(`[data-terminal-id="${id}"]`);
        if (tab.isSelected() && !pane?.querySelector('.terminal-name-input')) pane?.querySelector<HTMLTextAreaElement>('.xterm-helper-textarea')?.focus();
      });
    }
  };

  const openGitView = (name: string, config: { change: GitChange } | { selection: GitCommitSelection }) => {
    if (getTab(model, 'git-diff')) {
      model.doAction(Actions.updateNodeAttributes('git-diff', { name, config }));
    } else {
      const target = documentTabset(model);
      if (target) model.doAction(Actions.addNode({
        type: 'tab', id: 'git-diff', component: 'git-diff', enableDrag: false, name, config,
      }, target.getId(), DockLocation.CENTER, -1));
    }
    const tab = getTab(model, 'git-diff');
    if (tab) revealTab(model, tab);
  };

  const factory = (node: TabNode): ReactNode => {
    switch (node.getComponent()) {
      case 'explorer': return <Explorer root={root} blocked={!!recoveryBlocked} visible={node.isSelected() && isPanelShown(model, node)} refresh={refresh} reveal={reveal} decorations={decorations} preferences={explorerPreferences} onRefresh={() => setRefresh(value => value + 1)} onOpen={path => void openFile(path)} onFolder={() => void openFolder()} onOperation={(operation, returnFocus) => {
        fileOperationFocus.current = returnFocus ?? null;
        setFileOperation(operation);
        setFileError('');
      }} onCopyStatus={notify} />;
      case 'search': return <SearchPanel {...fileSearch} mode={searchMode} onModeChange={setSearchMode} root={root} blocked={!!recoveryBlocked} refresh={refresh}
        onOpenFile={path => void openFile(path)} onOpenMatch={match => { void openFile(match.path).then(() => setJump({ ...match, token: crypto.randomUUID() })); }} />;
      case 'git': return <GitPanel key={localRoot} {...gitProps} result={gitResult}
        onSwitch={(repo, branch) => updateGitWorktree(repo, 'switch', expectedRoot => invoke('git_switch', { expectedRoot, repo, branch }))}
        onPull={(repo, request) => updateGitWorktree(repo, 'pull', expectedRoot => invoke('git_receive', { expectedRoot, repo, request: { operation: 'pull', ...request } }))}
        onOpen={change => openGitView(`${fileName(change.path)} (Git diff)`, { change })}
        onCommit={selection => openGitView(`${selection.commit.id.slice(0, 7)} (Git commit)`, { selection })} />;
      case 'git-diff': {
        const config = node.getConfig() as { change: GitChange } | { selection: GitCommitSelection };
        if ('selection' in config) return <GitCommitView key={JSON.stringify([config.selection.repo, config.selection.commit.id])} {...gitProps} selection={config.selection} />;
        const { change } = config;
        const available = gitResult?.data?.some(repo => repo.changes.some(item => item.kind === change.kind && item.path === change.path));
        return <GitDiff key={`${change.kind}:${change.path}`} {...gitProps} change={change} available={available} />;
      }
      case 'file': {
        const file = files[node.getConfig().path];
        if (!file) return null;
        const bufferKey = `${file.path}:${bufferVersions[file.path] ?? 0}`;
        if (file.image) return recoveryBlocked
          ? <p className="panel-description">Reopen the project to preview this image.</p>
          : <ImagePreview key={bufferKey} path={file.path} name={file.name} root={root} />;
        const feature = languageFeature(languageId(file.path));
        return <Suspense fallback={<p className="panel-description">Loading editor…</p>}><Editor key={bufferKey} ref={activeFile === file.path ? activeEditor : undefined} file={file} diskVersion={diskVersions[file.path] ?? 0} jump={jump?.path === file.path ? jump : null}
          active={activeFile === file.path} minimapEnabled={minimapEnabled} minimapLines={minimapLines} preferences={{ ...editorPreferences, ...(file.indentation ?? resolveIndentation(editorPreferences, editorConfigs?.get(file.path))) }} languageWorkspace={languageWorkspace}
          lspEnabled={!isAbsolutePath(file.path) && !!feature && languageOptions[feature]}
          lintEnabled={!isAbsolutePath(file.path) && languageOptions.eslint && (feature === 'typescript' || feature === 'javascript')}
          onProblems={reportProblems} onDefinition={goToDefinition} onLanguageError={notify}
          onJumpError={() => notify('This search result no longer matches the open file. Save or reopen the file, then search again.')}
          onChange={(path, changes) => {
            const edit = (previous: Record<string, OpenFile>) => {
              if (!Object.hasOwn(previous, path)) return previous;
              const file = previous[path];
              const lineEnding = file.lineEnding ?? preferredLineEnding(file.content);
              const content = applyTextChanges(file.content, changes, lineEnding);
              return { ...previous, [path]: { ...file, content, lineEnding } };
            };
            // A disk check can run before the next render, and it must see this edit.
            filesRef.current = edit(filesRef.current);
            setFiles(edit);
          }}
          onSave={path => void saveFile(path)} onSaveAs={openSaveAs} onCursor={(line, col) => setPosition({ line, col })} /></Suspense>;
      }
      case 'problems': return <Problems key={problemsFile} file={problemsFile} problems={problems} onCopyStatus={notify} onOpen={problem => {
        void openLocation(problem.path, problem.line, problem.column);
      }} />;
      case 'terminal': return <div className="terminal-pane" data-terminal-id={node.getId()}>
        <Suspense fallback={null}><Terminal id={node.getId()} shellId={node.getConfig()?.shellId} /></Suspense>
        <TerminalList entries={terminalTabs(model).map(tab => ({ id: tab.getId(), name: tab.getName(), shell: profiles.find(profile => profile.id === tab.getConfig()?.shellId)?.name ?? tab.getConfig()?.shellId ?? 'PowerShell' }))}
          activeId={node.getId()} renamingId={node.isSelected() ? renamingTerminal : null}
          onSelect={id => selectTerminal(id)} onStartRename={id => selectTerminal(id, true)}
          onRename={(id, name) => { if (getTab(model, id)) model.doAction(Actions.renameTab(id, name)); setRenamingTerminal(null); }}
          onCancelRename={() => setRenamingTerminal(null)} onClose={id => { const tab = getTab(model, id); if (tab) closeTab(tab); }}
          onContextMenu={(id, event) => { const tab = getTab(model, id); if (tab) setTabMenu({ tab, anchor: { x: event.clientX, y: event.clientY }, origin: event.currentTarget }); }} />
      </div>;
      default: return <Welcome demoAvailable={!root} onOpenFolder={() => void openFolder()} onExploreDemo={() => void openFile('src/main.py')} />;
    }
  };

  const navigationSelected = (id: string) => {
    const tab = getTab(model, id);
    return !!tab && isPanelShown(model, tab) && tab.isSelected();
  };
  const gitSelected = navigationSelected('git');
  useEffect(() => {
    if (gitSelected) refreshGit();
  }, [gitSelected, refreshGit]);

  const togglePanel = (id: PanelId) => {
    const tab = getTab(model, id);
    if (tab && isPanelShown(model, tab)) hidePanels(model, [tab]);
    else showPanel(id);
  };
  const sidebarTabs = navigationPanelIds.map(id => getTab(model, id)).filter(tab => tab !== undefined);
  const sidebarShown = sidebarTabs.some(tab => isPanelShown(model, tab));
  const toggleSidebar = () => {
    const docked = sidebarTabs.filter(tab => tabsetOf(tab));
    if (sidebarShown) {
      hidePanels(model, docked, true);
      return;
    }
    restorePanelSizes(model);
    if (docked.length) return;

    const hidden = sidebarTabs.filter(tab => tab.getConfig()?.leveDock?.sidebar);
    const tabs = hidden.length ? hidden : navigationPanelIds.map(id => getTab(model, id) ?? panelTabs[id]);
    tabs.forEach(tab => dockPanel(model, tab, false));
    const selected = hidden.find(tab => tab.getConfig()?.leveDock?.selected) ?? getTab(model, 'explorer');
    if (selected) revealTab(model, selected);
  };
  const toggleTerminal = (origin: HTMLElement) => {
    const tabs = terminalTabs(model);
    if (tabs.some(tab => isPanelShown(model, tab))) hidePanels(model, tabs);
    else if (tabs.length) {
      restorePanelSizes(model);
      tabs.forEach(tab => dockPanel(model, tab, false));
      revealTab(model, tabs[0]);
    } else requestAnimationFrame(() => showTerminalMenu(origin));
  };
  const restoreWorkspace = () => {
    restorePanelSizes(model);
    panelIds.forEach(id => dockPanel(model, getTab(model, id) ?? panelTabs[id], false));
    terminalTabs(model).forEach(tab => dockPanel(model, tab, false));
  };
  const terminalShown = titleMenu?.name === 'View' && terminalTabs(model).some(tab => isPanelShown(model, tab));

  return <div ref={appShell} className="app-shell" onContextMenuCapture={event => event.preventDefault()}>
    <TitleBar root={root} inert={switchingBranch} openMenu={titleMenu?.name} onMenuChange={setTitleMenu} sidebarShown={sidebarShown} onToggleSidebar={toggleSidebar}
      projectPicker={projectPicker} projectMenuOpen={projectMenu} projectPickerDisabled={switchingProject} onToggleProjectMenu={() => setProjectMenu(value => !value)}
      onOpenSettings={() => setSettings('appearance')} report={notify} />
    {(recoveryBlocked || recoveryWarning || recoveryError) && <div className="recovery-banner" role="alert"><span>{recoveryBlocked || recoveryError || recoveryWarning}</span>
      {recoveryBlocked && <button className="button" onClick={() => { void checkpoint().then(saved => { if (saved) void recoverSession(); }); }}>Retry recovery</button>}
      {recoveryError && !recoveryLocked && !recoveryBlocked && <button className="button" onClick={() => void checkpoint()}>Retry backup</button>}
      {recoveryLocked && <button className="button" onClick={async () => {
        const accepted = native ? await confirmDialog('Replace the unreadable recovery snapshot? Existing recovery copies will be kept where possible.', { title: 'Start a new session', kind: 'warning' }) : window.confirm('Replace the unreadable recovery snapshot?');
        if (accepted) { recovery.unlockRecovery(); }
      }}>Start a new session</button>}
      {!recoveryBlocked && !recoveryError && <button className="icon-button" aria-label="Dismiss recovery warning" onClick={recovery.dismissWarning}><X size={15} /></button>}
    </div>}
    {externalChanges.conflicts.length > 0 && <div className="recovery-banner" role="alert">
      <span>{externalChanges.conflicts.map(file => file.name).join(', ')} changed on disk. Your unsaved edits were kept, and saving will not overwrite the new version.</span>
      {externalChanges.conflicts.map(file => <button key={file.path} className="button" title={file.path} onClick={() => void reopenTextFile(file.path)}>Reload {file.name}</button>)}
      <button className="icon-button" aria-label="Dismiss disk change warning" onClick={externalChanges.dismiss}><X size={15} /></button>
    </div>}
    <div className="workspace" inert={switchingBranch}><aside className="activity-bar" aria-label="Navigation">
      <button title="Explorer" className="activity-button" aria-pressed={navigationSelected('explorer')} onClick={() => showPanel('explorer')}><Files size={19} /></button>
      <button title="Find files (Ctrl+P)" className="activity-button" aria-pressed={navigationSelected('search')} onClick={() => { showPanel('search'); setTimeout(() => document.getElementById('file-search')?.focus(), 0); }}><Search size={19} /></button>
      <button title="Git changes" className="activity-button" aria-pressed={gitSelected} onClick={() => showPanel('git')}><GitBranch size={19} /></button>
      <button title="New terminal" className="activity-button" onClick={openTerminalMenu}><TerminalSquare size={21} /></button>
      <div className="activity-spacer" /><button title="Settings" className="activity-button" onClick={() => setSettings('appearance')}><Settings2 size={21} /></button>
    </aside><main className="layout-host" onMouseDownCapture={event => {
      if (event.button === 1 && event.target instanceof Element && event.target.closest('[role="tab"]')) event.preventDefault();
    }}><Layout model={model} factory={factory} onAction={onAction}
      onAuxMouseClick={(node, event) => {
        if (event.button !== 1 || !(node instanceof TabNode) || !node.isCloseable()) return;
        event.preventDefault();
        event.stopPropagation();
        closeTab(node);
      }}
      onContextMenu={(node, event) => {
        if (!(node instanceof TabNode) || !node.isCloseable()) return;
        event.stopPropagation();
        const origin = event.currentTarget;
        const anchor = event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : origin;
        setTabMenu({ tab: node, anchor, origin });
      }}
      onModelChange={current => {
        saveLayout(current);
        setLayoutVersion(value => value + 1);
        setActiveFile(previous => selectedFile(current, previous));
      }}
      onRenderTab={(node, values) => {
        if (node.getComponent() === 'problems') {
          values.content = <span className="problems-tab-label">Problems <span className="problems-count">{problems.length}</span></span>;
          return;
        }
        const path = node.getConfig()?.path;
        const dirty = path && files[path]?.content !== files[path]?.saved;
        if (dirty) values.content = <span>{node.getName()}<span className="dirty-dot" title="Unsaved changes">●</span></span>;
      }}
      onRenderTabSet={(node, values) => { if (node === terminalTabset(model)) values.stickyButtons.push(<button key="new" className="icon-button" title="New terminal" aria-haspopup="menu" onClick={openTerminalMenu}><Plus size={14} /></button>); }}
    />
      {tabMenu && model.getNodeById(tabMenu.tab.getId()) === tabMenu.tab && <PopupMenu
        anchor={tabMenu.anchor} container={tabMenu.tab.getLayoutRef() ?? undefined} returnFocusTo={tabMenu.origin}
        classNameMapper={workspaceMenuClassName}
        title="Tab actions" items={[
          ...(tabMenu.tab.getComponent() === 'terminal' ? [{ key: 'rename', label: 'Rename terminal…', onSelect: () => requestAnimationFrame(() => selectTerminal(tabMenu.tab.getId(), true)) }] : []),
          { key: 'close', label: 'Close tab', icon: <X size={14} />, onSelect: () => closeTab(tabMenu.tab) },
        ]}
        onClose={() => setTabMenu(null)}
      />}
    </main></div>
    {titleMenu && appShell.current && <TitleMenu key={titleMenu.name} menu={titleMenu} container={appShell.current} onClose={() => setTitleMenu(null)}
      canSave={!!activeFile && !activeImage} canSaveAll={canSaveAll} canSaveAs={canSaveAs} canConvertIndentation={!!activeDocument && !activeImage && !fileBusy}
      onOpenFolder={() => void openFolder()} onRecentProjects={() => setProjectMenu(true)}
      onSave={() => void saveFile(activeFile)} onSaveAll={() => void saveAll()} onSaveAs={() => openSaveAs()} onSaveCopyAs={() => openSaveAs(activeFile, 'saveCopyAs')}
      onConvertIndentation={style => activeEditor.current?.convertIndentation(style)} onOpenSettings={setSettings}
      onRestoreWorkspace={restoreWorkspace} isShown={id => isPanelShown(model, getTab(model, id))} onTogglePanel={togglePanel}
      terminalShown={terminalShown} onToggleTerminal={toggleTerminal} />}
    <StatusBar root={root} recovery={recoveryError || recoveryLocked ? 'unavailable' : checkpointTime ? 'saved' : 'pending'} checkpointTime={checkpointTime}
      path={activeFile} file={activeDocument} position={position} automaticIndentationLabel={automaticIndentationLabel}
      busy={fileBusy || switchingBranch || !!recoveryBlocked} encodingDisabled={switchingProject || closing} menuContainer={appShell.current}
      onChange={update => setFiles(previous => Object.hasOwn(previous, activeFile) ? { ...previous, [activeFile]: update(previous[activeFile]) } : previous)}
      onReopen={path => void reopenTextFile(path)} onSaveAs={(path, encoding) => void saveFile(path, encoding)} />
    {(!sessionReady || closing || switchingBranch) && <div className="session-loading" role="status">{branchOperation === 'pull' ? 'Pulling branch…' : switchingBranch ? 'Switching branch…' : closing ? 'Saving session…' : 'Restoring session…'}</div>}
    {notice && <div className="toast" role={notice.persistent ? 'alert' : 'status'}><span>{notice.message}</span><button className="icon-button" aria-label="Dismiss notification" onClick={() => setNotice(null)}><X size={15} /></button></div>}
    {fileOperation && <FileDialog key={JSON.stringify(fileOperation)} operation={fileOperation} root={localRoot} dirtyCount={'entry' in fileOperation ? Object.values(files).filter(file => withinEntry(file.path, fileOperation.entry.path) && file.content !== file.saved).length : 0} busy={fileBusy} error={fileError} onCancel={() => {
      if (fileBusy) return;
      setFileOperation(null);
      const returnFocus = fileOperationFocus.current;
      requestAnimationFrame(() => returnFocus?.focus());
    }} onSubmit={name => void applyFileOperation(name)} />}
    {projectMenu && <ProjectMenu projects={projects} root={root} onOpen={path => void openFolder(path)} onClose={restoreFocus => { setProjectMenu(false); if (restoreFocus) projectPicker.current?.focus(); }} />}
    {terminalMenu && <TerminalMenu position={terminalMenu} profiles={profiles} hasProject={!!root} onSelect={addTerminal} onClose={() => setTerminalMenu(null)} />}
    {settings && <SettingsDialog minimapEnabled={minimapEnabled} onMinimapEnabledChange={setMinimapEnabled} minimapLines={minimapLines} onMinimapLinesChange={setMinimapLines} initialSection={settings} versionLabel={native ? `v${version}` : 'Web preview'} explorerPreferences={explorerPreferences} onExplorerChange={setExplorerPreferences} languageOptions={languageOptions} hasProject={!!languageWorkspace}
      editorPreferences={editorPreferences} onEditorChange={setEditorPreferences}
      onLanguageChange={toggleLanguageSupport} onClose={() => setSettings(null)} onResetLayout={() => {
        const fresh = Model.fromJson(initialLayout());
        Object.values(filesRef.current).forEach(file => fresh.doAction(Actions.addNode({ type: 'tab', id: `file:${file.path}`, component: 'file', name: file.name, config: { path: file.path } }, 'documents', DockLocation.CENTER, -1)));
        setModel(fresh); saveLayout(fresh); setSettings(null);
      }} />}
  </div>;
}
