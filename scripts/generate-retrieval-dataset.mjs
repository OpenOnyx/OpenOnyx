// Fixture selection is an enum, never a filesystem location.
export function requireSynthetic(selection, env) {
  if (selection !== 'synthetic-v1' || Object.keys(env).some(k =>
    /^OO_EVAL_/i.test(k) && k !== 'OO_EVAL_FIXTURE')) {
    throw new Error('Explicit synthetic-v1 fixture required. Vault and output paths are forbidden.');
  }
}

export function syntheticDataset(env) {
  requireSynthetic(env.OO_EVAL_FIXTURE, env);
  const documents = Array.from({ length: 500 }, (_, i) => {
    const id = String(i).padStart(4, '0');
    return {
      path: `Atlas Sector${id}.md`,
      content: `Quartz${id} specimen${id} ` + 'Survey field measurements. '.repeat(i % 25 ? 4 : 180),
    };
  });
  const items = documents.filter((_, i) => i % 20 === 0).map(({ path }, i) => {
    const id = String(i * 20).padStart(4, '0');
    const title = path.slice(0, -3);
    return { id: i, targetPath: path, title, titleQuery: title, bodyQuery: `Quartz${id} specimen${id}` };
  });
  return { documents, items, itemCount: items.length, description: 'Synthetic lexical smoke', vault: 'synthetic-v1' };
}
