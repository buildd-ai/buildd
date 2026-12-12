import { describe, expect, it } from 'bun:test';
import { foldAbsorbed } from './approval-absorbed';

const row = (specId: string, replaces: string[] = []) => ({ specId, title: `Spec ${specId}`, replaces });
const ids = (rows: Array<{ specId: string; absorbs: Array<{ specId: string }> }>) =>
  rows.map((r) => (r.absorbs.length ? `${r.specId}[${r.absorbs.map((a) => a.specId).join(',')}]` : r.specId));

describe('foldAbsorbed', () => {
  it('keeps every row when none replaces another waiting row', () => {
    expect(ids(foldAbsorbed([row('a'), row('b', ['x'])]))).toEqual(['a', 'b']);
  });

  it('folds a waiting spec under the waiting spec whose head replaces it', () => {
    const out = foldAbsorbed([row('b'), row('a', ['b', 'c']), row('c'), row('d')]);
    expect(ids(out)).toEqual(['a[b,c]', 'd']);
    expect(out[0].absorbs[0]).toEqual({ specId: 'b', title: 'Spec b' });
  });

  it('keeps the incoming order of the rows it keeps', () => {
    expect(ids(foldAbsorbed([row('d'), row('b'), row('a', ['b'])]))).toEqual(['d', 'a[b]']);
  });

  it('folds a chain under its top row, so nothing disappears', () => {
    expect(ids(foldAbsorbed([row('a', ['b']), row('b', ['c']), row('c')]))).toEqual(['a[b,c]']);
  });

  it('leaves a cycle unfolded rather than hiding every row in it', () => {
    expect(ids(foldAbsorbed([row('a', ['b']), row('b', ['a'])]))).toEqual(['a', 'b']);
  });

  it('ignores a row naming itself', () => {
    expect(ids(foldAbsorbed([row('a', ['a'])]))).toEqual(['a']);
  });
});
