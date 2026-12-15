import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSearchWhere, tokenizeSearch, expandToken } from '../server/lib/search.js';

test('tokenizeSearch: розбиває на слова й прибирає символи LIKE', () => {
  assert.deepEqual(tokenizeSearch('  Самсунг  A16_% '), ['самсунг', 'a16']);
  assert.equal(tokenizeSearch('a b c d e f g h').length, 6);
});

test('expandToken: кириличний бренд -> латиниця', () => {
  assert.ok(expandToken('самсунг').includes('samsung'));
  assert.deepEqual(expandToken('a16'), ['a16']);
});

test('buildSearchWhere: І між словами, АБО між варіантами', () => {
  const where = buildSearchWhere('самсунг a16');
  assert.equal(where.AND.length, 2);
  assert.ok(where.AND[0].OR.some((c) => c.name?.contains === 'samsung'));
  assert.equal(buildSearchWhere('   '), null);
});
