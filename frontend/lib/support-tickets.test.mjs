import assert from 'node:assert/strict';
import { test } from 'node:test';
import { errorText, inState, parseTicketChat, parseTicketList, parseTicketSync, plural, syncText, titleOf } from './support-tickets.ts';

const ticket = (over = {}) => ({
  id: 1, agent_id: 4, account_id: 'ca_1', thread_id: 't1', subject: 'Where is my order?', customer: 'Ada <ada@example.com>', status: 'open',
  summary: null, summary_by: null, last_message_at: '2026-12-01T09:00:00+00:00', last_customer_at: null, status_changed_at: null,
  resolved_at: null, reopened_count: 0, chat_thread_id: null, ...over,
});
const list = (tickets) => ({ agent_id: 4, counts: { open: 1, waiting: 0, resolved: 0 }, tickets });

test('a good list is kept and unknown fields are dropped', () => {
  const parsed = parseTicketList(list([ticket({ body: 'SECRET' })]));
  assert.equal(parsed.tickets.length, 1);
  assert.equal(JSON.stringify(parsed).includes('SECRET'), false);
  assert.equal('account_id' in parsed.tickets[0], false);
});

test('anything off-shape is refused, not drawn half-way', () => {
  for (const bad of [null, 'x', [], {}, list('x'), list([null]), list([ticket({ status: 'closed' })]), list([ticket({ thread_id: '' })]),
    { ...list([]), counts: { open: -1, waiting: 0, resolved: 0 } }, { ...list([]), counts: null }, list([ticket({ reopened_count: 1.5 })])]) {
    assert.equal(parseTicketList(bad), null);
  }
});

test('titles, grouping and sort', () => {
  assert.equal(titleOf(ticket({ subject: null })), '(no subject)');
  const rows = [ticket({ id: 1 }), ticket({ id: 2, last_message_at: '2026-12-02T09:00:00+00:00' }), ticket({ id: 3, status: 'resolved' })];
  assert.deepEqual(inState(rows, 'open').map((t) => t.id), [2, 1]);
  assert.deepEqual(inState(rows, 'waiting'), []);
});

test('sync and chat answers are checked', () => {
  const sync = { created: 2, reopened: 1, waiting: 0, checked: 9, accounts: 1, partial: false, error: null };
  assert.deepEqual(parseTicketSync(sync), sync);
  assert.equal(parseTicketSync({ ...sync, partial: 'no' }), null);
  assert.deepEqual(parseTicketChat({ thread_id: 5, created: true, started: false }), { thread_id: 5, created: true, started: false });
  assert.equal(parseTicketChat({ thread_id: '5', created: true, started: false }), null);
});

test('refresh text says what changed and what could not be read', () => {
  const base = { created: 2, reopened: 1, waiting: 0, checked: 9, accounts: 1, partial: false, error: null };
  assert.equal(syncText(base), '2 new tickets, 1 ticket reopened by a customer reply.');
  assert.match(syncText({ ...base, partial: true }), /newest mail/);
  assert.match(syncText({ ...base, error: 'unavailable' }), /could not be read/);
  assert.match(syncText({ ...base, error: 'no_gmail' }), /Turn on Gmail/);
  assert.equal(plural(1, 'ticket'), '1 ticket');
  assert.match(errorText(404, ''), /share/);
  assert.equal(errorText(500, 'boom'), 'boom');
});
