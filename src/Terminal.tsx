import { useEffect, useRef, useState } from 'react';
import { Channel, invoke } from '@tauri-apps/api/core';
import { Terminal as XTerminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { native } from './workspace';
import { terminalTheme, useTheme } from './theme';
import { PROJECT_FILE_DROP, quoteTerminalPath } from './projectFileTransfer';

export default function Terminal({ id, shellId = 'powershell' }: { id: string; shellId?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const { theme } = useTheme();
  const themeRef = useRef(theme); themeRef.current = theme;
  const instance = useRef<XTerminal | undefined>(undefined);
  const copyAction = useRef<() => void>(() => {});
  const pasteAction = useRef<() => void>(() => {});
  useEffect(() => { if (instance.current) instance.current.options.theme = terminalTheme(theme); }, [theme]);
  const [error, setError] = useState('');
  useEffect(() => {
    const element = host.current;
    if (!element || !native) return;
    const insert = (event: Event) => {
      const path = (event as CustomEvent<string>).detail;
      if (!path || !instance.current) return;
      try {
        const text = quoteTerminalPath(path, shellId) + ' ';
        instance.current.focus();
        instance.current.paste(text);
        setError('');
      } catch (failure) { setError(`Could not insert file path: ${String(failure)}`); }
    };
    element.addEventListener(PROJECT_FILE_DROP, insert);
    return () => element.removeEventListener(PROJECT_FILE_DROP, insert);
  }, [shellId]);
  useEffect(() => {
    if (!host.current) return;
    let disposed = false;
    let started = false;
    const pendingInput: string[] = [];
    const terminal = new XTerminal({ cursorBlink: true, disableStdin: !native, fontFamily: '"Cascadia Code", Consolas, monospace', fontSize: 13, theme: terminalTheme(themeRef.current), scrollback: 3000 });
    instance.current = terminal;
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(host.current);
    const reportClipboardError = (action: string, err: unknown) => {
      if (!disposed) setError(`Could not ${action}: ${String(err)}`);
    };
    const copy = async () => {
      const text = terminal.getSelection();
      if (!text) return;
      try {
        if (native) await invoke('plugin:clipboard-manager|write_text', { text });
        else await navigator.clipboard.writeText(text);
        if (!disposed) {
          setError('');
          if (terminal.getSelection() === text) terminal.clearSelection();
        }
      } catch (err) { reportClipboardError('copy terminal selection', err); }
    };
    const paste = async () => {
      if (!native) return;
      try {
        const text = await invoke<string>('plugin:clipboard-manager|read_text');
        if (disposed) return;
        setError('');
        terminal.focus();
        // Let xterm normalize newlines and honor the shell's bracketed-paste mode.
        terminal.paste(text);
      } catch (err) { reportClipboardError('paste into terminal', err); }
    };
    copyAction.current = () => { void copy(); };
    pasteAction.current = () => { void paste(); };
    terminal.attachCustomKeyEventHandler(event => {
      if (event.type !== 'keydown' || event.altKey || event.isComposing) return true;
      const key = event.key.toLowerCase();
      const modifier = event.ctrlKey || event.metaKey;
      let action: (() => void) | undefined;
      if (key === 'enter' && !modifier && !event.shiftKey && terminal.hasSelection()) action = () => { void copy(); };
      else if ((modifier && key === 'c' && (event.shiftKey || terminal.hasSelection())) || (event.ctrlKey && key === 'insert')) action = () => { void copy(); };
      else if ((modifier && key === 'v') || (event.shiftKey && key === 'insert')) action = () => { void paste(); };
      else if (modifier && event.shiftKey && key === 'a') action = () => terminal.selectAll();
      else if (modifier && event.shiftKey && key === 'k') action = () => terminal.clear();
      if (!action) return true;
      event.preventDefault(); event.stopPropagation();
      action();
      return false;
    });
    const element = host.current;
    const rightMouseDown = (event: MouseEvent) => {
      if (event.button === 2) { event.preventDefault(); event.stopPropagation(); }
    };
    const rightClick = (event: MouseEvent) => {
      event.preventDefault(); event.stopPropagation();
      void paste();
    };
    element.addEventListener('mousedown', rightMouseDown, true);
    element.addEventListener('contextmenu', rightClick, true);
    const cleanupClipboard = () => {
      element.removeEventListener('mousedown', rightMouseDown, true);
      element.removeEventListener('contextmenu', rightClick, true);
      copyAction.current = () => {}; pasteAction.current = () => {};
    };
    fit.fit();
    const observer = new ResizeObserver(() => {
      if (!host.current?.clientWidth || !host.current.clientHeight) return;
      fit.fit();
      if (started) void invoke('terminal_resize', { id, cols: terminal.cols, rows: terminal.rows }).catch(() => {});
    });
    observer.observe(host.current);
    if (!native) {
      terminal.writeln('Browser preview — local shell commands cannot run here.');
      terminal.writeln('Open the Leve desktop app to use this terminal.');
      return () => { disposed = true; cleanupClipboard(); observer.disconnect(); terminal.dispose(); instance.current = undefined; };
    }
    setError('');
    const output = new Channel<number[]>();
    output.onmessage = bytes => { if (!disposed) terminal.write(new Uint8Array(bytes)); };
    const input = terminal.onData(data => {
      if (started) void invoke('terminal_write', { id, data }).catch(err => { if (!disposed) setError(String(err)); });
      else pendingInput.push(data);
    });
    void invoke('terminal_start', { id, shellId, cols: terminal.cols, rows: terminal.rows, output }).then(() => {
      started = true;
      if (disposed) void invoke('terminal_close', { id }).catch(() => {});
      else {
        // ConPTY may ask for the cursor position before the start command resolves.
        for (const data of pendingInput) void invoke('terminal_write', { id, data }).catch(err => setError(String(err)));
        pendingInput.length = 0;
        terminal.focus();
      }
    }).catch(err => { if (!disposed) setError(`Could not start terminal: ${String(err)}. Close this tab and choose a shell with + to try again.`); });
    return () => {
      disposed = true;
      cleanupClipboard();
      observer.disconnect(); input.dispose(); terminal.dispose(); instance.current = undefined;
      if (started) void invoke('terminal_close', { id }).catch(() => {});
    };
  }, [id, shellId]);

  return <div className="terminal-shell">
    <div className="terminal-toolbar" role="toolbar" aria-label="Terminal actions">
      <button title="Copy selection (Enter / Ctrl+C / Ctrl+Shift+C)" onClick={() => copyAction.current()}>Copy</button>
      <button title="Paste (Ctrl+V / Ctrl+Shift+V / right-click)" disabled={!native} onClick={() => pasteAction.current()}>Paste</button>
      <button title="Select all terminal output (Ctrl+Shift+A)" onClick={() => { instance.current?.selectAll(); instance.current?.focus(); }}>Select all</button>
      <button title="Clear terminal scrollback (Ctrl+Shift+K)" onClick={() => { instance.current?.clear(); instance.current?.focus(); }}>Clear</button>
      <details className="terminal-help"><summary>Shortcuts</summary><div>
        <p>Copy: Enter or Ctrl+C with selection, Ctrl+Shift+C or Ctrl+Insert.</p>
        <p>Enter with selection copies and clears the selection. Without selection it runs the command.</p>
        <p>Paste: right-click, Ctrl+V, Ctrl+Shift+V or Shift+Insert.</p>
        <p>Ctrl+C without selection interrupts the running command.</p>
        <p>Tab completes commands and paths. ↑ / ↓ browse command history.</p>
        <p>PowerShell / Bash: Ctrl+R searches history; Ctrl+← / → moves by word.</p>
        <p>Home / End moves to the start / end of the command. Editing shortcuts depend on the shell.</p>
      </div></details>
    </div>
    <div ref={host} className="terminal-host" />{error && <div role="alert" className="terminal-error">{error}</div>}
  </div>;
}
