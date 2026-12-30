import { Actions, BorderNode, DockLocation, Model, TabNode, TabSetNode, type IJsonModel } from 'flexlayout-react';
import { documentTabset, getTab, hiddenPanelsBorder, panelTabs, tabsetOf } from './dockPanels';

const LAYOUT_KEY = 'leve.layout.v1';

export function fileTab(model: Model, path: string): TabNode | undefined {
  let found: TabNode | undefined;
  model.visitNodes(node => { if (node instanceof TabNode && node.getComponent() === 'file' && node.getConfig()?.path === path) found = node; });
  return found;
}

export function selectedFile(model: Model, previous: string): string {
  const active = model.getActiveTabset()?.getSelectedNode();
  if (active?.getComponent() === 'file') return active.getConfig().path;
  if (active?.getComponent() === 'git-diff') return '';

  // Clicking a utility panel keeps the selected editor as the active file.
  const previousTab = previous ? fileTab(model, previous) : undefined;
  const parent = previousTab?.getParent();
  if ((parent instanceof TabSetNode || parent instanceof BorderNode) && parent.getSelectedNode() === previousTab) return previous;

  const document = documentTabset(model)?.getSelectedNode();
  return document?.getComponent() === 'file' ? document.getConfig().path : '';
}
// FlexLayout only removes empty tabsets that are closeable. Hide the group close button separately.
const tabsetCleanup = { tabSetEnableClose: true, tabSetEnableCloseButton: false, tabSetEnableDeleteWhenEmpty: true };
export const initialLayout = (): IJsonModel => ({
  global: { ...tabsetCleanup, tabEnableRename: false, tabSetMinWidth: 170, tabSetMinHeight: 100, tabSetEnableMaximize: true },
  borders: [hiddenPanelsBorder()],
  layout: { type: 'row', weight: 100, children: [
    { type: 'tabset', id: 'navigation', weight: 20, children: [
      panelTabs.explorer, panelTabs.search, panelTabs.git,
    ] },
    { type: 'row', weight: 80, children: [
      { type: 'tabset', id: 'documents', weight: 73, children: [
        { type: 'tab', id: 'welcome', name: 'Welcome', component: 'welcome', enableClose: false },
      ] },
      { type: 'tabset', id: 'terminals', weight: 27, children: [panelTabs.problems] },
    ] },
  ] },
});

export function loadLayout(savedLayout?: IJsonModel, restoredFiles?: Set<string>) {
  try {
    const raw = savedLayout ? JSON.stringify(savedLayout) : localStorage.getItem(LAYOUT_KEY);
    if (raw) {
      const json = JSON.parse(raw) as IJsonModel;
      json.global = { ...json.global, ...tabsetCleanup };
      // Restore validated file buffers and leave terminal sessions and diff views closed.
      const panelNames: Record<string, string> = { explorer: 'Explorer', search: 'Search', welcome: 'Welcome' };
      const clean = (node: { type?: string; children?: any[]; component?: string; selected?: number; name?: string; enableDeleteWhenEmpty?: boolean }) => {
        if (node.type === 'tabset') delete node.enableDeleteWhenEmpty;
        if (node.component && panelNames[node.component]) node.name = panelNames[node.component];
        if (node.children) node.children = node.children.filter(n => n.component !== 'terminal' && n.component !== 'git-diff' && (n.component !== 'file' || restoredFiles?.has(n.config?.path)));
        if (node.selected !== undefined) node.selected = 0;
        node.children?.forEach(clean);
      };
      clean(json.layout);
      json.borders ??= [];
      if (!json.borders.some(border => border.location === 'left')) json.borders.push(hiddenPanelsBorder());
      json.borders.forEach(clean);
      const model = Model.fromJson(json);
      if (model.getNodeById('explorer') && model.getNodeById('search') && documentTabset(model)) {
        if (!model.getNodeById('problems') && model.getNodeById('terminals')) {
          model.doAction(Actions.addNode(panelTabs.problems, 'terminals', DockLocation.CENTER, 0));
        }
        const navigation = tabsetOf(getTab(model, 'explorer')) ?? tabsetOf(getTab(model, 'search'));
        if (!model.getNodeById('git') && navigation) {
          model.doAction(Actions.addNode(panelTabs.git, navigation.getId(), DockLocation.CENTER, -1, false));
        }
        return model;
      }
    }
  } catch { /* Fall back to the standard layout if stored data is incompatible. */ }
  return Model.fromJson(initialLayout());
}

export function saveLayout(model: Model) {
  try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(model.toJson())); } catch { /* Storage can be unavailable in private mode. */ }
}
