import { describe, expect, it } from 'vitest';
import { fitDockTools, normalizePinnedTools } from '../src/utils/studioTools';

describe('studio dock preferences and overflow', () => {
  it('preserves missing plugin IDs and stable order while rejecting invalid preferences', () => {
    expect(normalizePinnedTools(['library', null, 'plugin:calendar:open', 'library', 3, '', 'graph']))
      .toEqual(['library', 'plugin:calendar:open', 'graph']);
  });
  it('recovers safely from a stored value of the wrong type', () => {
    expect(normalizePinnedTools({ pins: [] })).toEqual(['library', 'search', 'graph', 'canvas', 'ai']);
  });
  it('reserves room for More even when no other tool fits', () => {
    const tools = [{ label: 'Library' }, { label: 'Search' }, { label: 'Graph' }];
    expect(fitDockTools(tools, 100)).toEqual([]);
    expect(fitDockTools(tools, 157)).toEqual([tools[0]]);
    expect(fitDockTools(tools, 158)).toEqual(tools.slice(0, 2));
    expect(fitDockTools(tools, 206)).toEqual(tools);
    expect(fitDockTools(tools, 600)).toEqual(tools);
  });
  it('keeps a prefix of the pinned order instead of rearranging tools to fill gaps', () => {
    const tools = [{ label: 'Library' }, { label: 'A tool with a very long name' }, { label: 'Graph' }];
    expect(fitDockTools(tools, 158)).toEqual(tools.slice(0, 2));
    expect(fitDockTools(tools, 206)).toEqual(tools);
  });
});
