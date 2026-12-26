import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { closeSync, constants, fstatSync, lstatSync, mkdtempSync, openSync, writeFileSync } from 'node:fs';
import { requireSynthetic } from './generate-retrieval-dataset.mjs';

export function evaluationEnvironment(args, env, root) {
  requireSynthetic(args.length === 1 ? args[0] : undefined, env);
  if ('OO_EVAL_FIXTURE' in env) throw Error('Inherited fixture selection forbidden');
  return {
    HOME: root, XDG_CACHE_HOME: root, XDG_CONFIG_HOME: root, XDG_DATA_HOME: root,
    XDG_STATE_HOME: root, TMPDIR: root, PATH: dirname(process.execPath),
    OO_EVAL_FIXTURE: args[0], NO_COLOR: '1',
  };
}

// The child gets no output path. Only publish to the original directory descriptor.
export function privateRun() {
  if (process.platform !== 'linux') throw Error('Pinned results directory requires Linux');
  const root = mkdtempSync('/tmp/openonyx-eval-');
  const fd = openSync(root, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  const original = fstatSync(fd, { bigint: true });
  function check() {
    const named = lstatSync(root, { bigint: true });
    if (!named.isDirectory() || named.dev !== original.dev || named.ino !== original.ino ||
        named.uid !== BigInt(process.getuid()) || (named.mode & 0o077n)) throw Error('Unsafe result directory');
  }
  return {
    root,
    check,
    publish(summary) {
      check();
      writeFileSync('/proc/self/fd/' + fd + '/summary.json', JSON.stringify(summary), { flag: 'wx', mode: 0o600 });
    },
    close() { closeSync(fd); },
  };
}

export function run(args, env) {
  evaluationEnvironment(args, env, '');
  const dir = privateRun();
  try {
    dir.check();
    const result = spawnSync(process.execPath, [
      'node_modules/vitest/vitest.mjs', 'run', '--config', 'scripts/evaluation.config.ts',
      'tests/e2e/retrieval.eval.ts', 'tests/e2e/vault-intelligence.eval.ts',
    ], {
      cwd: fileURLToPath(new URL('../', import.meta.url)),
      env: evaluationEnvironment(args, env, dir.root), encoding: 'utf8', timeout: 180000,
    });
    const match = result.stdout?.match(/^OO_SUMMARY (.+)$/m);
    if (result.status !== 0 || !match) throw Error('Synthetic evaluation failed');
    const summary = JSON.parse(match[1], (_, value) => {
      if (typeof value !== 'number' && typeof value !== 'object') throw Error('Invalid aggregate');
      return value;
    });
    dir.publish(summary);
    console.log('Synthetic evaluation passed. Private aggregate in ' + dir.root + '/summary.json');
  } finally {
    dir.close();
  }
}
