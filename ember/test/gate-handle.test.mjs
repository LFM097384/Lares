import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redactPII } from '../core/gate/l1.mjs';

test('L1: usernames in metadata/account context are redacted, ordinary words kept', () => {
  assert.doesNotMatch(redactPII("the PDF metadata shows author 'zlei' and a creation date", []), /zlei/);
  assert.doesNotMatch(redactPII('用户名是zlei', []), /zlei/);
  assert.doesNotMatch(redactPII('username: jdoe', []), /jdoe/);
  assert.equal(redactPII('the author of the report argued', []), 'the author of the report argued');
  assert.equal(redactPII('the account was closed', []), 'the account was closed');
});

test('L1: "login with" is no handle; a login that is given is', () => {
  for (const s of ['the login works with two accounts', 'please test the login with two accounts', 'the login page is slow', 'username and password', 'the user id field', 'login is broken']) assert.equal(redactPII(s, []), s);
  for (const s of ['login: kofim', 'username kofim', 'the username is kofim', 'login jdoe42', 'the login is j_doe', 'user id = kofim']) assert.doesNotMatch(redactPII(s, []), /kofim|jdoe42|j_doe/, s);
});
