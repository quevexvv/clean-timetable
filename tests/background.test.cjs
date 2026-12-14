const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const mockI18n = require('./helpers/i18n.cjs');
function background({ tabs = {}, action = { onClicked: { addListener() {} } } } = {}) {
  let handler;
  const data = {};
  const browser = {
    action, tabs,
    i18n: mockI18n(),
    runtime: { id: 'test@local.invalid', onMessage: { addListener(fn) { handler = fn; } } },
    storage: { local: {
      async get(key) { return structuredClone({ [key]: data[key] }); },
      async set(value) { Object.assign(data, structuredClone(value)); },
    } },
  };
  const context = vm.createContext({ browser, URL, structuredClone });
  for (const name of ['core/site.js', 'core/rules.js', 'core/store.js', 'background.js']) {
    vm.runInContext(readFileSync(join(__dirname, '../src/extension', name), 'utf8'), context);
  }
  return handler;
}
const sender = { id: 'test@local.invalid', url: 'https://my-rasp.tpu.ru/gruppa_900001/2026/10/view.html' };
const publicSender = { ...sender, url: 'https://ro-rasp.tpu.ru/gruppa_900001/view.html' };
test('toolbar click reports missing panels and clears the warning after a successful click', async () => {
  let click;
  const sent = [];
  const badges = new Map();
  const titles = new Map();
  let response;
  background({
    action: {
      onClicked: { addListener(listener) { click = listener; } },
      async setBadgeText({ tabId, text }) { badges.set(tabId, text); },
      async setTitle({ tabId, title }) { titles.set(tabId, title); },
    },
    tabs: { async sendMessage(id, message, options) {
      sent.push(structuredClone({ id, message, options }));
      if (id === 5) throw new Error('No receiving end');
      return response;
    } },
  });
  await click({ id: 0 });
  await click({ id: 5 });
  for (const id of [0, 5]) {
    assert.equal(badges.get(id), '!');
    assert.equal(titles.get(id), mockI18n().getMessage('panelUnavailable'));
  }
  response = { handled: false };
  await click({ id: 0 });
  assert.equal(badges.get(0), '!');
  response = { handled: true };
  await click({ id: 0 });
  assert.equal(badges.get(0), '');
  assert.equal(titles.get(0), mockI18n().getMessage('togglePanel'));
  assert.equal(badges.get(5), '!');
  await click({});
  await click(null);
  assert.deepEqual(sent, [0, 5, 0, 0].map(id => ({ id, message: { kind: 'tpu:toggle-panel' }, options: { frameId: 0 } })));
});
test('background rejects other origins, pages, senders and cross-group writes', async () => {
  const send = background();
  for (const change of [{ url: 'https://example.com/gruppa_900001/2026/10/view.html' },
    { url: 'http://ro-rasp.tpu.ru/gruppa_900001/view.html' },
    { url: 'https://ro-rasp.tpu.ru.example.com/gruppa_900001/view.html' },
    { url: 'https://my-rasp.tpu.ru/user_1/2026/10/view.html' },
    { url: 'https://ro-rasp.tpu.ru/user_1/2026/10/view.html' },
    { url: 'https://ro-rasp.tpu.ru/gruppa_900001/2026/11/extra/view.html' }, { id: 'other@extension' }]) {
    assert.ok((await send({ kind: 'tpu:get' }, { ...sender, ...change })).error);
  }
  const foreignLesson = { group: '999', subject: 'Английский язык', type: 'ПР', teacherIds: ['1'] };
  assert.match((await send({ kind: 'tpu:update', action: 'hide', lesson: foreignLesson }, publicSender)).error,
    /Группа занятия не совпадает со страницей/);
  assert.equal((await send({ kind: 'tpu:get' }, sender)).state.rules.length, 0);
  assert.equal(send({ kind: 'unrelated' }, sender), undefined);
});
test('background serializes updates across both sites and returns the same group state', async () => {
  const send = background();
  const item = { group: '900001', subject: 'Английский язык', type: 'ПР', teacherIds: ['1'] };
  const results = await Promise.all([sender, publicSender].map((tab, i) => send({
    kind: 'tpu:update', action: 'hide', lesson: { ...item, teacherIds: [`${i + 1}`] },
  }, tab)));
  assert.ok(results.every(result => !result.error));
  for (const tab of [sender, publicSender]) {
    const { state } = await send({ kind: 'tpu:get' }, tab);
    assert.deepEqual(Array.from(state.rules, rule => rule.teacherIds[0]), ['1', '2']);
  }
});
test('only explicit additions cross groups, and teacher pages can only add their consultations', async () => {
  const send = background();
  const target = { group: '900002', label: '8К32' };
  const destination = { ...sender, url: sender.url.replace('900001', target.group) };
  const lesson = { group: '900001', sourceLabel: '8К31', subject: 'Физика', type: 'ПР',
    teacherIds: ['1'], time: '08:30', date: '2026-11-02' };
  const message = { kind: 'tpu:add', action: 'subscribe', lesson, target };
  for (const change of [{ target: { ...target, group: lesson.group } }, { action: 'remove' },
    { lesson: { ...lesson, group: '123' } }, { target: { ...target, group: '../' } }]) {
    assert.ok((await send({ ...message, ...change }, sender)).error);
  }
  const teacher = { ...sender, url: 'https://ro-rasp.tpu.ru/user_1/view.html' };
  assert.ok((await send({ ...message, lesson: { ...lesson, group: '1' } }, teacher)).error);
  const consultation = { ...lesson, type: 'КС', subject: 'Консультация', group: '1' };
  const results = await Promise.all([send(message, publicSender),
    send({ ...message, lesson: consultation }, teacher),
    send({ kind: 'tpu:update', action: 'hide', lesson: { ...lesson, group: target.group } }, destination)]);
  assert.ok(results.every(result => !result.error));
  const { state } = await send({ kind: 'tpu:get' }, destination);
  assert.equal(state.additions.length, 2);
  assert.ok(state.additions.some(entry => entry.teacherPage));
  assert.equal(state.rules.length, 1);
  assert.equal((await send({ kind: 'tpu:get' }, sender)).state.additions, undefined);
  const skip = { kind: 'tpu:edit-addition', action: 'skip', lesson };
  assert.ok((await send(skip, teacher)).error);
  assert.equal((await send(skip, destination)).state.additions[0].skipped.length, 1);
});
