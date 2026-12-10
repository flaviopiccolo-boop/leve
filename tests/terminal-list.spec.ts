import { expect, test } from '@playwright/test';

test.afterEach(async ({ page }) => { await page.close({ runBeforeUnload: false }); });

test('terminal list selects, renames and closes the same running sessions as the top tabs', async ({ page }) => {
  await page.addInitScript(() => {
    let callbackId = 0;
    const calls = { starts: [] as string[], closes: [] as string[], writes: [] as { id: string; data: string }[] };
    Object.assign(window, { isTauri: true, terminalCalls: calls, __TAURI_INTERNALS__: {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback: () => ++callbackId,
      unregisterCallback: () => {},
      invoke: async (command: string, args: any = {}) => {
        if (command === 'session_load') return null;
        if (command === 'plugin:event|listen') return 1;
        if (command === 'list_shells') return [{ id: 'powershell', name: 'PowerShell', available: true }];
        if (command === 'terminal_start') calls.starts.push(args.id);
        if (command === 'terminal_close') calls.closes.push(args.id);
        if (command === 'terminal_write') calls.writes.push({ id: args.id, data: args.data });
      },
    } });
  });
  await page.goto('/');
  await expect(page.getByText('Recovery saved', { exact: true })).toBeVisible();
  const plus = page.getByRole('button', { name: 'New terminal', exact: true }).first();
  for (let i = 0; i < 2; i++) {
    await plus.click();
    await page.getByRole('menuitem', { name: 'PowerShell', exact: true }).click();
  }
  const list = page.locator('.terminal-list:visible');
  await expect(list.getByRole('button', { name: /^Select terminal/ })).toHaveCount(2);
  await expect(list.getByRole('button', { name: 'Select terminal 2: PowerShell', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const shell = await page.locator('.terminal-host:visible').boundingBox();
  const sidebar = await list.boundingBox();
  expect(sidebar!.x).toBeGreaterThanOrEqual(shell!.x + shell!.width);
  await list.getByRole('button', { name: 'Select terminal 1: PowerShell', exact: true }).click();
  await expect(page.locator('.terminal-pane:visible .xterm-helper-textarea')).toBeFocused();
  await page.keyboard.type('first session');
  const firstId = await page.evaluate(() => (window as any).terminalCalls.starts[0]);
  await expect.poll(() => page.evaluate(() => (window as any).terminalCalls.writes)).toEqual(
    Array.from('first session', data => ({ id: firstId, data })),
  );
  await list.getByRole('button', { name: 'Select terminal 1: PowerShell', exact: true }).dblclick();
  const name = list.getByRole('textbox', { name: 'Terminal name' });
  await expect(name).toBeFocused();
  await name.fill('API server');
  await name.press('Enter');
  await expect(page.getByRole('tab', { name: 'API server', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(list.getByRole('button', { name: 'Select terminal 1: API server', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await list.getByRole('button', { name: 'Rename terminal 1: API server', exact: true }).click();
  await name.fill('discarded');
  await name.press('Escape');
  await expect(page.getByRole('tab', { name: 'API server', exact: true })).toBeVisible();
  const first = list.getByRole('button', { name: 'Select terminal 1: API server', exact: true });
  await first.press('F2');
  await name.fill('   ');
  await name.press('Enter');
  await expect(first).toBeVisible();

  await list.getByRole('button', { name: 'Select terminal 2: PowerShell', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename terminal…', exact: true }).click();
  await expect(name).toBeFocused();
  await name.fill('Tests');
  await name.press('Enter');
  await expect(page.getByRole('tab', { name: 'Tests', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'API server', exact: true }).click();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('tab', { name: 'API server', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename terminal…', exact: true }).click();
  await name.fill('Backend');
  await name.press('Tab');
  await expect(page.getByRole('tab', { name: 'Backend', exact: true })).toBeVisible();
  const calls = await page.evaluate(() => (window as any).terminalCalls);
  expect(calls.starts).toHaveLength(2);
  expect(calls.closes).toEqual([]);
  expect(calls.writes.map((write: { data: string }) => write.data).join('')).toBe('first session');
  await page.screenshot({ path: 'artifacts/terminal-list.png' });
  await list.getByRole('button', { name: 'Close terminal 1: Backend', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Backend', exact: true })).toHaveCount(0);
  await expect(list.getByRole('button', { name: 'Select terminal 1: Tests', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).terminalCalls.closes)).toEqual([calls.starts[0]]);
  await page.getByRole('tab', { name: 'Tests', exact: true }).locator('.flexlayout__tab_button_trailing').click();
  await expect(page.locator('.terminal-list:visible')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as any).terminalCalls.closes)).toEqual(calls.starts);
});
