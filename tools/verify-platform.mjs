import { spawnSync } from 'node:child_process';

// CI splits these checks between its Linux and Windows runners.
if (process.platform === 'win32') {
  console.log('Skipping native sanitizers on Windows (covered by Linux CI).');
  run('pwsh', [
    '-NoProfile',
    '-File',
    'tools/signing/rebuild-squirrel.spec.ps1',
  ]);
} else {
  console.log(
    'Skipping Squirrel packaging outside Windows (covered by Windows CI).'
  );
  run('bash', ['tools/test-native-capture.sh']);
}

function run(command, args) {
  console.log('>', command, ...args);
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error?.code === 'ENOENT') {
    console.warn(`Skipping platform check because ${command} is not on PATH.`);
    return;
  }
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
