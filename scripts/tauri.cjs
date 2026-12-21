// Prepare the app's private GTK dependency once, before native Linux builds.
// Windows/macOS and non-build CLI commands pass straight through to Tauri.
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const cli = require('@tauri-apps/cli');

const args = process.argv.slice(2);
if (process.platform === 'linux' && ['dev', 'build', 'bundle'].includes(args[0]) && !args.includes('--help') && !args.includes('-h')) {
  const prepare = path.join(__dirname, 'linux', 'prepare-gtk-frame-pacing.py');
  const ready = spawnSync('python3', [prepare, '--check']);
  if (ready.status !== 0) {
    const build = spawnSync('python3', [prepare], { stdio: 'inherit' });
    if (build.status !== 0) process.exit(build.status || 1);
  }
}

cli.run(args, 'npm run tauri').catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
