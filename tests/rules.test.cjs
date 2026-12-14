const { test } = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../src/extension/core/rules.js');
const base = { group: '900001', subject: 'Английский язык', type: 'ЛК', teacherIds: ['101'], teacherLabel: 'Орлова Т. Н.', date: '2026-11-02', time: '08:30' };

test('permanent rules match subject, teacher, type and group on other weeks', () => {
  const state = rules.change(rules.emptyState(), 'hide', base);
  assert.ok(rules.reason(state, { ...base, date: '2027-01-11', room: 'different' }));
  for (const difference of [{ group: '900002' }, { subject: 'Физика' }, { type: 'ПР' },
    { type: 'ЛБ' }, { teacherIds: ['102'] }, { teacherIds: [] }]) {
    assert.equal(rules.reason(state, { ...base, ...difference }), '');
  }
});
test('normalization ignores whitespace, case, teacher order and room', () => {
  assert.equal(rules.ruleKey(base), rules.ruleKey({ ...base, subject: '  АНГЛИЙСКИЙ\u00a0язык  ', room: '235' }));
  assert.equal(rules.ruleKey({ ...base, teacherIds: ['2', '1', '2'] }), rules.ruleKey({ ...base, teacherIds: ['1', '2'] }));
  assert.notEqual(rules.ruleKey({ ...base, teacherIds: ['1', '2'] }), rules.ruleKey({ ...base, teacherIds: ['1'] }));
});
test('skip affects only one calendar date and time', () => {
  const state = rules.change(rules.emptyState(), 'skip', base);
  assert.ok(rules.reason(state, base));
  assert.equal(rules.reason(state, { ...base, date: '2026-11-09' }), '');
  assert.equal(rules.reason(state, { ...base, time: '10:25' }), '');
  assert.equal(rules.reason(rules.change(state, 'restore', base), base), '');
});
test('restoring one occurrence preserves the permanent rule and can be skipped again', () => {
  let state = rules.change(rules.emptyState(), 'hide', base);
  state = rules.change(state, 'restore', base);
  assert.equal(rules.reason(state, base), '');
  assert.ok(rules.reason(state, { ...base, date: '2026-11-09' }));
  assert.equal(state.rules.length, 1);
  state = rules.change(state, 'skip', base);
  assert.ok(rules.reason(state, base));
  state = rules.change(state, 'restore', base);
  assert.equal(rules.reason(state, base), '');
});
test('disabling a rule preserves an independently skipped occurrence', () => {
  let state = rules.change(rules.emptyState(), 'hide', base);
  state = rules.change(state, 'skip', base);
  state = rules.change(state, 'unhide', base);
  assert.ok(rules.reason(state, base));
  assert.equal(rules.reason(state, { ...base, date: '2026-11-09' }), '');
});
test('new permanent hide clears prior per-occurrence restores; input is not mutated', () => {
  const initial = rules.emptyState();
  let state = rules.change(initial, 'hide', base);
  state = rules.change(state, 'restore', base);
  state = rules.change(state, 'hide', base);
  assert.equal(state.rules.length, 1);
  assert.ok(rules.reason(state, base));
  assert.deepEqual(initial, rules.emptyState());
});
test('invalid and future data are rejected', () => {
  assert.throws(() => rules.validateState({ version: 2 }));
  assert.throws(() => rules.validateState({ ...rules.emptyState(), allowed: ['not json'] }), /invalidExceptions/);
  assert.throws(() => rules.ruleKey({ ...base, subject: '' }));
  assert.throws(() => rules.change(rules.emptyState(), 'skip', { ...base, date: undefined }));
  assert.throws(() => rules.change(rules.emptyState(), 'anything', base));
});
test('subscriptions track a class across moves and isolate exceptions by source and slot', () => {
  const item = { ...base, sourceLabel: '8К31' };
  const subscribed = rules.changeAddition(rules.emptyState(), 'subscribe', item);
  const moved = { ...item, date: '2026-11-09', time: '10:25', room: '205' };
  const skipped = rules.changeAddition(subscribed, 'skip', moved);
  const [entry] = skipped.additions;
  assert.equal(entry.date, undefined);
  assert.ok(rules.matches(entry, item));
  assert.ok(rules.matches(entry, moved));
  for (const change of [{ group: '2' }, { teacherPage: true }, { type: 'ПР' },
    { teacherIds: ['2'] }, { subject: 'Физика' }]) {
    assert.equal(rules.matches(entry, { ...moved, ...change }), false);
  }
  assert.deepEqual(entry.skipped, [rules.slot(moved)]);
  assert.deepEqual(rules.changeAddition(skipped, 'restore', moved), subscribed);
  assert.deepEqual(rules.changeAddition(skipped, 'remove', entry).additions, []);
  assert.deepEqual(subscribed.additions[0].skipped, []);
});

test('one-off additions are idempotent and can be upgraded to a subscription', () => {
  const item = { ...base, sourceLabel: '8К31' };
  const once = rules.changeAddition(rules.emptyState(), 'add', item);
  assert.deepEqual(rules.changeAddition(once, 'add', item), once);
  assert.equal(rules.matches(once.additions[0], { ...item, time: '10:25' }), false);
  const next = rules.changeAddition(once, 'add', { ...item, time: '10:25' });
  assert.equal(next.additions.length, 2);
  assert.equal(rules.changeAddition(next, 'remove', item).additions.length, 1);
  const all = rules.changeAddition(next, 'subscribe', item);
  assert.equal(all.additions.length, 1);
  assert.deepEqual(rules.changeAddition(all, 'add', item), all);
  assert.throws(() => rules.validateState({ ...all, additions: [{}] }));
});
test('a shared class remains visible while one subscribed source still offers it', () => {
  const first = { ...base, sourceLabel: 'A' };
  const second = { ...first, group: '123', sourceLabel: 'B' };
  const weeks = new Map([first, second].map(item => [rules.sourceId(item), [{ lesson: item }]]));
  let state = rules.changeAddition(rules.emptyState(), 'subscribe', first);
  state = rules.changeAddition(state, 'subscribe', second);
  state = rules.changeAddition(state, 'skip', first);
  for (const order of [state.additions, [...state.additions].reverse()]) {
    const chosen = rules.selectAdditions(order, weeks, []);
    assert.equal(chosen.length, 1);
    assert.equal(chosen[0].item.lesson, second);
    assert.equal(chosen[0].skipped, false);
    assert.equal(rules.selectAdditions(order, weeks, [base]).length, 0);
  }
  state = rules.changeAddition(state, 'skip', second);
  assert.equal(rules.selectAdditions(state.additions, weeks, [])[0].skipped, true);
});
test('saved teacher sources must identify a consultation with exactly that instructor', () => {
  const item = { ...base, group: '101', teacherPage: true, sourceLabel: 'Орлова', type: 'КС' };
  const state = rules.changeAddition(rules.emptyState(), 'subscribe', item);
  const [entry] = state.additions;
  for (const change of [{ type: 'ПР' }, { teacherIds: ['102'] }, { teacherIds: ['101', '102'] }]) {
    assert.throws(() => rules.validateState({ ...state, additions: [{ ...entry, ...change }] }), /unsupportedRules/);
  }
});
