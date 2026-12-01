import { expect, test, type Page } from '@playwright/test';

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
        if (command === 'list_shells') return [{ id: 'powershell', name: 'PowerShell', available: true }];
        if (command === 'plugin:event|listen') { listeners.set(args.event, args.handler); return args.handler; }
        if (command === 'prepare_dropped_file') return args.path.replaceAll('\\', '/');
        if (command === 'read_file') return `# ${args.path}\noriginal content\n`;
        if (command === 'write_file') { fixture.saves.push(args); return; }
        if (command === 'terminal_start') { args.output.onmessage(Array.from(new TextEncoder().encode('terminal output ação\r\n\x1b[?2004h'))); return; }
        if (command === 'terminal_write') { fixture.writes.push(args.data); return; }
        if (command === 'plugin:clipboard-manager|write_text') { fixture.copied.push(args.text); return; }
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
