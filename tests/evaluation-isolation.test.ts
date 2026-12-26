import { expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { syntheticDataset } from '../scripts/generate-retrieval-dataset.mjs';
import { evaluationEnvironment, privateRun, run } from '../scripts/evaluation-runner.mjs';

it('rejects all path selectors before note access, discovery, publication or network', () => {
  const decoy = privateRun();
  fs.writeFileSync(decoy.root + '/canary.md', 'synthetic canary');
  fs.symlinkSync(decoy.root, decoy.root + '/escape');
  const fetch = vi.spyOn(globalThis, 'fetch');
  const spies = [vi.spyOn(fs, 'readFileSync'), vi.spyOn(fs, 'readdirSync'),
    vi.spyOn(fs.promises, 'readFile'), vi.spyOn(fs.promises, 'readdir'), vi.spyOn(fs, 'writeFileSync')];
  try {
    for (const selector of [undefined, '', 'bad', decoy.root, '../escape', decoy.root + '/escape']) {
      expect(() => syntheticDataset({ OO_EVAL_FIXTURE: selector })).toThrow(/^Explicit synthetic-v1/);
      expect(() => run(selector == null ? [] : [selector], {})).toThrow(/^Explicit synthetic-v1/);
    }
    for (const key of ['OO_EVAL_VAULT', 'OO_EVAL_FIXTURE', 'OO_EVAL_OUTPUT']) {
      expect(() => run(['synthetic-v1'], { [key]: decoy.root })).toThrow(/^(Explicit|Inherited)/);
    }
    expect(() => run(['synthetic-v1', 'docs/performance/embedding/retrieval-evaluation-results.json'], {})).toThrow();
    for (const spy of [...spies, fetch]) expect(spy).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    decoy.close();
  }
});

it('uses generated documents and a minimal child environment', () => {
  const env = evaluationEnvironment(['synthetic-v1'], { HOME: 'bad', TOKEN: 'bad', XDG_DATA_HOME: 'bad' }, 'private');
  expect(Object.values(env)).not.toContain('bad');
  expect(syntheticDataset(env).documents).toHaveLength(500);
  expect(() => syntheticDataset({})).toThrow();
});

it('prevents overwrite, symlink output and root replacement', () => {
  const first = privateRun();
  const second = privateRun();
  try {
    first.publish({ count: 500 });
    expect(() => first.publish({})).toThrow();
    fs.symlinkSync(first.root + '/summary.json', second.root + '/summary.json');
    expect(() => second.publish({})).toThrow();
    expect(fs.readFileSync(first.root + '/summary.json', 'utf8')).toBe('{"count":500}');
    fs.renameSync(first.root, first.root + '-original');
    fs.mkdirSync(first.root, { mode: 0o700 });
    expect(() => first.publish({})).toThrow('Unsafe result directory');
  } finally {
    first.close();
    second.close();
  }
});

it('separates both opt-ins from ordinary discovery', () => {
  expect(fs.readFileSync('vite.config.ts', 'utf8')).toContain('include: ["tests/**/*.test.ts"]');
  for (const file of ['retrieval', 'vault-intelligence']) {
    const source = fs.readFileSync('tests/e2e/' + file + '.eval.ts', 'utf8');
    expect(source).not.toMatch(/node:fs|OO_EVAL_VAULT|fetch\(/);
    expect(source).toContain('syntheticDataset(process.env)');
  }
});
