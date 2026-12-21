// Share one on-demand download between reading view and live-preview callouts.
let loading: Promise<typeof import('marked-katex-extension')['default']> | undefined;

export function loadMarkdownMath() {
  return loading ||= Promise.all([
    import('marked-katex-extension'), import('katex/dist/katex.min.css'),
  ]).then(([module]) => module.default).catch(error => { loading = undefined; throw error; });
}
