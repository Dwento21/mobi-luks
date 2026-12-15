import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword } from '../server/lib/security.js';
import { createHttpError, publicErrorMessage } from '../server/lib/common.js';

test('пароль: правильний проходить, неправильний і зіпсований хеш — ні', async () => {
  const hash = await hashPassword('correct horse battery');
  assert.match(hash, /^pbkdf2\$\d+\$[0-9a-f]+\$[0-9a-f]+$/);
  assert.equal(await verifyPassword('correct horse battery', hash), true);
  assert.equal(await verifyPassword('wrong password', hash), false);
  assert.equal(await verifyPassword('x', 'garbage'), false);
  assert.equal(await verifyPassword('x', ''), false);
});

test('два хеші одного пароля різні (унікальна сіль)', async () => {
  assert.notEqual(await hashPassword('same-password'), await hashPassword('same-password'));
});

test('publicErrorMessage не віддає клієнту внутрішні помилки', () => {
  assert.equal(publicErrorMessage(createHttpError('Товар закінчився', 409), 'Failed'), 'Товар закінчився');
  assert.equal(publicErrorMessage(new Error('connect ECONNREFUSED 127.0.0.1:5432'), 'Failed to create order'), 'Failed to create order');
  assert.equal(publicErrorMessage(undefined, 'Failed'), 'Failed');
});
