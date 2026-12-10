import { expect, test, type Page } from '@playwright/test';

test.afterEach(async ({ page }) => { await page.close({ runBeforeUnload: false }); });

async function desktop(page: Page) {
  await page.addInitScript(() => {
    let callbackId = 0;
    const callbacks = new Map<number, (event: unknown) => void>();
    const listeners = new Map<string, number>();
    const fixture = {
      clipboard: 'ação\nsecond line', writes: [] as string[], saves: [] as any[], copied: [] as string[],
      failClipboard: false,
      drop(paths: string[]) {
        const id = listeners.get('tauri://drag-drop');
        if (id) callbacks.get(id)?.({ event: 'tauri://drag-drop', id, payload: { paths, position: { x: 400, y: 200 } } });
      },
    };
    Object.assign(window, { fixture, isTauri: true, __TAURI_INTERNALS__: {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback: (callback: (event: unknown) => void) => { callbacks.set(++callbackId, callback); return callbackId; },
      unregisterCallback: () => {},
      invoke: async (command: string, args: any = {}) => {
        if (command === 'session_load') return null;
        if (command === 'plugin:dialog|open') return 'C:\\meu projeto';
        if (command === 'set_workspace') return args.path;
        if (command === 'list_directory') return args.path ? [
          { name: "ação d'água.py", path: "src/ação d'água.py", directory: false },
        ] : [{ name: 'src', path: 'src', directory: true }];
        if (command === 'list_shells') return [
          { id: 'powershell', name: 'PowerShell', available: true },
          { id: 'cmd', name: 'CMD', available: true },
          { id: 'git-bash', name: 'Git Bash', available: true },
          { id: 'pwsh', name: 'PowerShell 7', available: true },
        ];
        if (command === 'plugin:event|listen') { listeners.set(args.event, args.handler); return args.handler; }
        if (command === 'prepare_dropped_file') return args.path.replaceAll('\\', '/');
        if (command === 'read_file') return `# ${args.path}\noriginal content\n`;
        if (command === 'write_file') { fixture.saves.push(args); return; }
        if (command === 'terminal_start') { args.output.onmessage(Array.from(new TextEncoder().encode('terminal output ação\r\n\x1b[?2004h'))); return; }
        if (command === 'terminal_write') { fixture.writes.push(args.data); return; }
        if (command === 'plugin:clipboard-manager|write_text') {
          if (fixture.failClipboard) throw new Error('Clipboard busy');
          fixture.copied.push(args.text); return;
        }
        if (command === 'plugin:clipboard-manager|read_text') {
          if (fixture.failClipboard) throw new Error('Clipboard busy');
          return fixture.clipboard;
        }
      },
    } });
  });
  await page.goto('/');
  await expect(page.getByText('Recovery saved', { exact: true })).toBeVisible();
}

test('native file drops open separate tabs, preserve dirty buffers and save standalone files', async ({ page }) => {
  await desktop(page);
  await page.evaluate(() => (window as any).fixture.drop(['C:\\outside\\first.py']));
  await expect(page.getByRole('tab', { name: 'first.py', exact: true })).toBeVisible();
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText('# unsaved change');
  await page.evaluate(() => (window as any).fixture.drop(['C:\\outside\\second.py', 'C:\\outside\\third.py']));
  await expect(page.getByRole('tab', { name: 'third.py', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'second.py', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'first.py', exact: true }).click();
  await expect(page.locator('.cm-content:visible')).toContainText('# unsaved change');
  await expect(page.locator('.cm-content:visible')).not.toContainText('second.py');
  await page.evaluate(() => (window as any).fixture.drop(['C:\\outside\\first.py']));
  await expect(page.getByRole('tab', { name: 'first.py', exact: true })).toHaveCount(1);
  await page.keyboard.press('Control+s');
  await expect.poll(() => page.evaluate(() => (window as any).fixture.saves)).toEqual([
    { path: 'C:/outside/first.py', content: '# C:/outside/first.py\noriginal content\n# unsaved change', expected: '# C:/outside/first.py\noriginal content\n' },
  ]);
});

test('project context menus copy relative and full paths for files and folders', async ({ page }) => {
  await desktop(page);
  await page.locator('.project-picker').click();
  await page.getByRole('menuitem', { name: 'Open another folder…' }).click();
  const file = page.getByRole('button', { name: "ação d'água.py", exact: true });
  await expect(file).toBeVisible();
  for (const [row, relative, full] of [
    [file, "src/ação d'água.py", "C:\\meu projeto\\src\\ação d'água.py"],
    [page.getByRole('button', { name: 'src', exact: true }), 'src', 'C:\\meu projeto\\src'],
  ] as const) {
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Copy relative path', exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as any).fixture.copied.at(-1))).toBe(relative);
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Copy full path', exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as any).fixture.copied.at(-1))).toBe(full);
  }
  await page.evaluate(() => { (window as any).fixture.failClipboard = true; });
  await file.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Copy relative path', exact: true }).click();
  await expect(page.getByText('Could not copy path to the clipboard.', { exact: true })).toBeVisible();
});

for (const [shell, quoted] of [
  ['PowerShell', "'C:\\meu projeto\\src\\ação d''água.py'"],
  ['PowerShell 7', "'C:\\meu projeto\\src\\ação d''água.py'"],
  ['CMD', '"C:\\meu projeto\\src\\ação d\'água.py"'],
  ['Git Bash', "'C:/meu projeto/src/ação d'\\''água.py'"],
] as const) test(`dragging a project file pastes its quoted full path into ${shell} without submitting`, async ({ page }) => {
  await desktop(page);
  await page.locator('.project-picker').click();
  await page.getByRole('menuitem', { name: 'Open another folder…' }).click();
  await page.getByRole('button', { name: 'New terminal', exact: true }).first().click();
  await page.getByRole('menuitem', { name: shell, exact: true }).click();
  const input = page.locator('.xterm-helper-textarea');
  await expect(input).toBeFocused();
  await page.keyboard.type('python ');
  await page.evaluate(() => { (window as any).fixture.writes = []; });
  await page.getByRole('button', { name: "ação d'água.py", exact: true }).dragTo(page.locator('.terminal-host'));
  await expect.poll(() => page.evaluate(() => (window as any).fixture.writes)).toEqual([
    `\x1b[200~${quoted} \x1b[201~`,
  ]);
  await expect(input).toBeFocused();
  await expect(page.getByRole('tab', { name: "ação d'água.py", exact: true })).toHaveCount(0);
  if (shell === 'PowerShell') {
    const source = await page.getByRole('button', { name: "ação d'água.py", exact: true }).boundingBox();
    const target = await page.locator('.terminal-host').boundingBox();
    await page.mouse.move(source!.x + 20, source!.y + source!.height / 2);
    await page.mouse.down();
    await page.mouse.move(target!.x + 50, target!.y + 50, { steps: 5 });
    await expect(page.locator('.terminal-file-drop-target')).toHaveCount(1);
    await expect(page.locator('.project-file-drag-preview')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.locator('.project-file-drag-preview')).toHaveCount(0);
    await expect(page.locator('.terminal-file-drop-target')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => (window as any).fixture.writes)).toEqual([`\x1b[200~${quoted} \x1b[201~`]);
  }
});

test('browser file drop cannot insert file contents into the open editor', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'main.py', exact: true }).click();
  const content = await page.locator('.cm-content').innerText();
  const transfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(['UNWANTED INSERTION'], 'dropped.txt', { type: 'text/plain' }));
    return data;
  });
  await page.locator('.cm-content').dispatchEvent('drop', { dataTransfer: transfer });
  await expect.poll(() => page.locator('.cm-content').innerText()).toBe(content);
  await expect(page.getByRole('tab', { name: 'main.py', exact: true }).locator('.dirty-dot')).toHaveCount(0);
});

test('terminal supports clipboard shortcuts, right-click paste and shell control keys without duplicates', async ({ page }) => {
  await desktop(page);
  await page.getByRole('button', { name: 'New terminal', exact: true }).first().click();
  await page.getByRole('menuitem', { name: 'PowerShell', exact: true }).click();
  const input = page.locator('.xterm-helper-textarea');
  await expect(input).toBeFocused();
  await page.keyboard.press('Control+Shift+a');
  await page.keyboard.press('Control+c');
  await expect.poll(() => page.evaluate(() => (window as any).fixture.copied.map((text: string) => text.trimEnd()))).toEqual(['terminal output ação']);
  await expect.poll(() => page.evaluate(() => (window as any).fixture.writes)).toEqual([]);
  const screen = page.locator('.xterm-screen');
  await screen.dblclick({ position: { x: 12, y: 8 } });
  await input.press('Enter');
  await expect.poll(() => page.evaluate(() => (window as any).fixture.copied.map((text: string) => text.trimEnd()))).toEqual(['terminal output ação', 'terminal']);
  await expect.poll(() => page.evaluate(() => (window as any).fixture.writes)).toEqual([]);
  // Copying ends the selection, so the next Enter must reach the shell exactly once.
  await input.press('Enter');
  await expect.poll(() => page.evaluate(() => (window as any).fixture.writes)).toEqual(['\r']);
  await input.press('Escape');
  await page.evaluate(() => { (window as any).fixture.writes = []; });
  await input.press('Control+c');
  await input.press('Control+p');
  await expect.poll(() => page.evaluate(() => (window as any).fixture.writes)).toEqual(['\x03', '\x10']);
  await page.evaluate(() => { (window as any).fixture.writes = []; });
  for (const key of ['Control+v', 'Control+Shift+v', 'Shift+Insert']) await input.press(key);
  await page.locator('.terminal-host').click({ button: 'right' });
  const pasted = '\x1b[200~ação\rsecond line\x1b[201~';
  await expect.poll(() => page.evaluate(() => (window as any).fixture.writes)).toEqual([pasted, pasted, pasted, pasted]);
  await page.evaluate(() => { (window as any).fixture.failClipboard = true; });
  await input.press('Control+v');
  await expect(page.getByRole('alert')).toContainText('Clipboard busy');
  await expect.poll(() => page.evaluate(() => (window as any).fixture.writes.length)).toBe(4);
});
