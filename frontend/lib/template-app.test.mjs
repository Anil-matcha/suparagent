import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activeAccounts, templateAppGrant, templateAppLabel } from './template-app.ts';

const account = (id, toolkit, status = 'ACTIVE') => ({ id, toolkit, alias: null, status, created_at: null, updated_at: null });

test('the label uses the curated name, a readable name for X, then a tidied slug', () => {
  assert.equal(templateAppLabel('github'), 'GitHub');
  assert.equal(templateAppLabel('googleads'), 'Google Ads');
  assert.equal(templateAppLabel('twitter'), 'X (Twitter)');
  assert.equal(templateAppLabel('some_new_app'), 'Some new app');
});

test('only active accounts of that app count', () => {
  const all = [account('a', 'github'), account('b', 'github', 'EXPIRED'), account('c', 'gmail')];
  assert.deepEqual(activeAccounts(all, 'github').map((x) => x.id), ['a']);
  assert.deepEqual(activeAccounts(null, 'github'), []);
});

test('the grant is read only for every connected account, and nothing when none is connected', () => {
  const all = [account('a', 'github'), account('d', 'github'), account('c', 'gmail')];
  assert.deepEqual(templateAppGrant('github', all), { connector_scopes: { github: 'read' }, connector_account_scopes: { github: ['a', 'd'] } });
  assert.equal(templateAppGrant('twitter', all), null);
  assert.equal(templateAppGrant('github', null), null);
  assert.equal(templateAppGrant('github', [account('b', 'github', 'EXPIRED')]), null);
});
