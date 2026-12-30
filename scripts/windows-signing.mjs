// Tauri runs this as its signCommand (see src-tauri/tauri.signing.conf.json).
// SignPath signs uploaded artifacts instead of running a local tool, so the installer is bundled twice:
//   collect: copy the app and uninstaller, exactly as they will ship, to <dir>/unsigned
//   apply:   put the copies signed by SignPath, from <dir>/signed, in their place
// The finished installer is signed afterwards by the release workflow.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';

const file = process.argv[2];
const phase = process.env.LEVE_SIGN_PHASE;
const directory = process.env.LEVE_SIGN_DIR;
if (!file || !directory || !['collect', 'apply'].includes(phase)) {
  console.error('Set LEVE_SIGN_PHASE to collect or apply, set LEVE_SIGN_DIR, and pass a file.');
  process.exit(1);
}

const name = basename(file).toLowerCase();
// NSIS plugins are third-party binaries, which Leve must not sign as its own.
if (name.endsWith('.dll') || name.endsWith('-setup.exe')) {
  console.log(`Left as is: ${name}`);
  process.exit(0);
}

// NSIS passes the uninstaller as a temporary file with a generated name.
const target = name === 'leve-editor.exe' ? 'leve-editor.exe' : 'uninstall.exe';
if (phase === 'collect') {
  mkdirSync(join(directory, 'unsigned'), { recursive: true });
  copyFileSync(file, join(directory, 'unsigned', target));
} else {
  const signed = join(directory, 'signed', target);
  if (!existsSync(signed)) {
    console.error(`Missing signed file: ${signed}`);
    process.exit(1);
  }
  copyFileSync(signed, file);
}
console.log(`${phase}: ${name} -> ${target}`);
