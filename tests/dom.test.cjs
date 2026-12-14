const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { JSDOM } = require('jsdom');
const rules = require('../src/extension/core/rules.js');
const createStore = require('../src/extension/core/store.js');
const mockI18n = require('./helpers/i18n.cjs');
require('../src/extension/core/site.js');
const fixture = readFileSync(join(__dirname, 'fixtures/week.html'), 'utf8');
const manifest = require('../src/extension/manifest.json');
const scripts = manifest.content_scripts[0].js;
const tick = async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)); };
const groupUrl = (host = 'my-rasp', week = 10) => `https://${host}.tpu.ru/gruppa_900001/2026/${week}/view.html`;
function setup({ url = groupUrl(), failRead = false, failWrite = false, html = fixture, data = {}, locale } = {}) {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only' });
  const { window } = dom;
  const listeners = [];
  const adapter = {
    async get(key) { if (failRead) throw new Error('read denied'); return structuredClone({ [key]: data[key] }); },
    async set(patch) {
      if (failWrite) throw new Error('quota exceeded');
      Object.assign(data, structuredClone(patch));
      listeners.forEach(listener => listener(Object.fromEntries(Object.keys(patch).map(key => [key, {}])), 'local'));
    },
  };
  const store = createStore(adapter);
  const messages = [];
  const incoming = [];
  const extensionId = 'test@local.invalid';
  window.structuredClone = structuredClone;
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  window.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new window.Event('close')); };
  window.browser = {
    i18n: mockI18n(locale),
    runtime: {
      id: extensionId,
      onMessage: { addListener(listener) { incoming.push(listener); } },
      async sendMessage(message) {
        messages.push(message);
        try {
          if (message.kind === 'tpu:add') {
            await store.add(message.target, message.action, { ...message.lesson, teacherPage: url.includes('/user_') });
            return { saved: true };
          }
          if (message.kind === 'tpu:edit-addition') return { state: await store.editAddition('900001', message.action, message.lesson) };
          return { state: message.kind === 'tpu:get' ? await store.get('900001') : await store.update('900001', message.action, message.lesson) }; }
        catch (error) { return { error: error.message }; }
      },
    },
    storage: { local: adapter, onChanged: { addListener(listener) { listeners.push(listener); } } },
  };
  const load = name => window.eval(readFileSync(join(__dirname, '../src/extension', name), 'utf8'));
  scripts.forEach(load);
  const document = window.document;
  const visible = id => [...document.querySelectorAll(`#${id} .tpu-lesson`)].filter(node => !node.hidden);
  const click = (parent, text) => {
    const button = [...parent.querySelectorAll('button')].find(node => node.textContent === text && !node.hidden);
    assert.ok(button, `Button exists: ${text}`);
    assert.equal(button.disabled, false);
    const details = button.closest('details');
    if (details && !details.open) details.querySelector('summary').click();
    button.click();
  };
  const toolbarClick = (id = extensionId) => {
    let response;
    incoming.forEach(listener => listener({ kind: 'tpu:toggle-panel' }, { id }, result => { response = result; }));
    return response;
  };
  return { dom, window, document, data, messages, store, visible, click, load, toolbarClick };
}
test('toolbar toggles the initially hidden panel in the active page without changing the view or rules', async t => {
  const app = setup();
  const other = setup();
  t.after(() => { app.dom.window.close(); other.dom.window.close(); });
  await tick();
  const panel = app.document.querySelector('.tpu-panel');
  const toggle = panel.querySelector('input');
  assert.equal(panel.hidden, true);
  assert.equal(app.toolbarClick('other@extension'), undefined);
  assert.equal(panel.hidden, true);
  assert.equal(app.toolbarClick().handled, true);
  assert.equal(panel.hidden, false);
  assert.equal(other.document.querySelector('.tpu-panel').hidden, true);
  assert.equal(app.document.activeElement, toggle);
  toggle.click();
  app.toolbarClick();
  assert.equal(panel.hidden, true);
  assert.equal(app.document.activeElement, app.document.querySelector('.timetable'));
  app.toolbarClick();
  assert.equal(toggle.checked, true);
  assert.deepEqual(app.messages.map(message => message.kind), ['tpu:get']);
});
test('toolbar reports when a group page has no timetable yet', async t => {
  const app = setup({ html: '<body><div id="raspisanie-table"></div></body>' });
  t.after(() => app.dom.window.close());
  assert.equal(app.toolbarClick().handled, false);
  const table = new app.window.DOMParser().parseFromString(fixture, 'text/html').querySelector('.timetable');
  app.document.querySelector('#raspisanie-table').append(table);
  await tick();
  assert.equal(app.toolbarClick().handled, true);
  assert.equal(app.document.querySelector('.tpu-panel').hidden, false);
});
test('parser maps rowspan correctly and preserves missing-teacher and unknown blocks', async t => {
  const app = setup(); t.after(() => app.dom.window.close()); await tick();
  const parsed = app.window.TpuFilter.parser.parse;
  const raw = new JSDOM(fixture, { url: groupUrl() });
  t.after(() => raw.window.close());
  const broken = raw.window.document.createElement('a');
  broken.href = 'http://[';
  broken.textContent = 'Invalid unrelated link';
  raw.window.document.querySelector('#lecture').append(broken);
  const records = parsed(raw.window.document.querySelector('table'), '900001');
  const lecture = records.find(record => record.cell.id === 'lecture').blocks[0].lesson;
  assert.equal(lecture.date, '2026-11-04');
  const lab = records.find(record => record.cell.id === 'lab').blocks[0].lesson;
  assert.equal(lab.date, '2026-11-04');
  assert.equal(lab.time, '10:25');
  assert.deepEqual(Array.from(records.find(record => record.cell.id === 'missing-teacher').blocks[0].lesson.teacherIds), []);
  assert.equal(app.document.querySelector('#unknown').textContent, 'Неизвестный формат занятия');
  assert.equal(app.document.querySelector('#encrypted').dataset.tpuPrepared, undefined);
  assert.equal(app.document.querySelectorAll('#double a[href*="user_"]').length, 2);
  assert.equal(app.document.querySelector('.tpu-count').textContent, 'Скрыто 0 пар');
});
test('hide, full view, restore, skip and disable keep exact rule scope', async t => {
  const app = setup(); t.after(() => app.dom.window.close()); await tick();
  assert.equal(app.document.querySelector('.tpu-panel').hidden, true);
  app.click(app.visible('double')[0], 'Скрывать всегда');
  assert.equal(app.document.querySelector('dialog').open, true);
  assert.equal(app.document.querySelector('dialog').closest('[hidden]'), null);
  assert.match(app.document.querySelector('.tpu-confirm-description').textContent, /Английский язык · ПР · Орлова/);
  app.click(app.document.querySelector('dialog'), 'Скрывать всегда'); await tick();
  assert.equal(app.visible('double').length, 1);
  assert.equal(app.visible('repeat').length, 0);
  assert.equal(app.visible('lecture').length, 1);
  assert.equal(app.visible('lab').length, 1);
  assert.equal(app.visible('double')[0].classList.contains('tpu-divider'), false);
  assert.equal(app.document.querySelector('#double hr'), null);
  const saved = JSON.stringify(app.data);
  app.toolbarClick();
  const label = app.document.querySelector('.tpu-toggle');
  const toggle = label.querySelector('input[role="switch"]');
  assert.equal(toggle.type, 'checkbox');
  assert.equal(toggle.labels[0], label);
  assert.equal(label.textContent, 'Полное расписание');
  assert.equal(toggle.checked, false);
  label.click(); await tick();
  assert.equal(toggle.checked, true);
  assert.equal(app.visible('double').length, 2);
  assert.equal(JSON.stringify(app.data), saved);
  app.click(app.visible('double')[0], 'Вернуть эту пару'); await tick();
  toggle.click(); await tick();
  assert.equal(app.visible('double').length, 2);
  assert.equal(app.visible('repeat').length, 0);
  app.click(app.visible('double')[0], 'Пропустить пару'); await tick();
  assert.equal(app.visible('double').length, 1);
  app.click(app.document.querySelector('.tpu-rules'), 'Отключить правило'); await tick();
  assert.equal(app.visible('double').length, 1);
  assert.equal(app.visible('repeat').length, 1);
});
test('ro-rasp reuses exact my-rasp rules and recognizes links on both TPU hosts', async t => {
  const original = setup();
  t.after(() => original.dom.window.close());
  await tick();
  original.click(original.visible('double')[0], 'Скрывать всегда');
  original.click(original.document.querySelector('dialog'), 'Скрывать всегда');
  await tick();

  const html = fixture
    .replace('href="/user_101/', 'href="https://ro-rasp.tpu.ru/user_101/')
    .replace('href="/user_102/', 'href="https://my-rasp.tpu.ru/user_102/');
  const app = setup({ url: groupUrl('ro-rasp'), html, data: original.data });
  t.after(() => app.dom.window.close());
  await tick();
  assert.equal(app.document.querySelectorAll('.tpu-panel').length, 1);
  assert.match(app.visible('double')[0].textContent, /Соколова/);
  assert.equal(app.visible('double').length, 1);
  assert.equal(app.visible('repeat').length, 0);
  assert.equal(app.visible('lecture').length, 1);
  app.click(app.visible('double')[0], 'Скрывать всегда');
  assert.match(app.document.querySelector('.tpu-confirm-description').textContent, /Соколова/);
  app.click(app.document.querySelector('dialog'), 'Отмена');

  app.toolbarClick();
  app.document.querySelector('.tpu-toggle input').click();
  app.click(app.visible('double')[0], 'Вернуть эту пару');
  await tick();
  app.document.querySelector('.tpu-toggle input').click();
  assert.equal(app.visible('double').length, 2);
  assert.equal(app.visible('repeat').length, 0);
});
test('skip, empty cell, restore and a fresh page retain the saved choice', async t => {
  const app = setup(); t.after(() => app.dom.window.close()); await tick();
  app.click(app.visible('lecture')[0], 'Пропустить пару'); await tick();
  assert.equal(app.visible('lecture').length, 0);
  assert.ok(app.document.querySelector('#lecture').classList.contains('tpu-empty'));
  app.load('content/app.js'); await tick();
  assert.equal(app.document.querySelectorAll('.tpu-panel').length, 1);
  assert.equal(app.document.querySelectorAll('#double .tpu-actions').length, 2);
  const replacement = new app.window.DOMParser().parseFromString(fixture, 'text/html').querySelector('#raspisanie-table');
  app.document.querySelector('#raspisanie-table').replaceWith(replacement); await tick();
  assert.equal(app.visible('lecture').length, 0);
  assert.equal(app.document.querySelector('.tpu-panel').hidden, true);
  app.toolbarClick();
  app.document.querySelector('.tpu-toggle input').click(); await tick();
  const another = new app.window.DOMParser().parseFromString(fixture, 'text/html').querySelector('#raspisanie-table');
  app.document.querySelector('#raspisanie-table').replaceWith(another); await tick();
  assert.equal(app.document.querySelector('.tpu-panel').hidden, false);
  assert.equal(app.document.querySelectorAll('.tpu-dialog').length, 1);
  assert.equal(app.document.querySelector('.tpu-toggle input').checked, true);
  assert.equal(app.visible('lecture').length, 1);
  app.click(app.visible('lecture')[0], 'Вернуть эту пару'); await tick();
  assert.ok(!app.document.querySelector('#lecture').classList.contains('tpu-empty'));
  assert.equal((await app.store.get('900001')).skipped.length, 0);
});
test('delayed site decryption is detected without storing encrypted names', async t => {
  const app = setup(); t.after(() => app.dom.window.close()); await tick();
  const subject = app.document.querySelector('#encrypted span');
  subject.textContent = 'Немецкий';
  subject.title = 'Немецкий язык';
  subject.classList.remove('encrypt'); await tick();
  assert.equal(app.document.querySelectorAll('#encrypted .tpu-actions').length, 1);
  assert.equal(app.document.querySelector('.tpu-count').textContent, 'Скрыто 0 пар');
});
test('replacement of tbody in the same table does not retain stale lessons', async t => {
  const app = setup(); t.after(() => app.dom.window.close()); await tick();
  const original = new app.window.DOMParser().parseFromString(fixture, 'text/html');
  app.document.querySelector('tbody').replaceWith(original.querySelector('tbody')); await tick();
  assert.equal(app.document.querySelector('.tpu-count').textContent, 'Скрыто 0 пар');
  assert.equal(app.document.querySelectorAll('.tpu-panel').length, 1);
});
test('write failure keeps the lesson visible and reports an error', async t => {
  const app = setup({ failWrite: true }); t.after(() => app.dom.window.close()); await tick();
  app.click(app.visible('lecture')[0], 'Пропустить пару'); await tick();
  assert.equal(app.visible('lecture').length, 1);
  assert.match(app.document.querySelector('.tpu-error').textContent, /quota exceeded/);
  assert.equal(app.document.querySelector('.tpu-error').hidden, false);
  assert.equal(app.document.querySelector('.tpu-panel').hidden, false);
});
test('read failure leaves lessons visible and disables unsafe edits', async t => {
  const app = setup({ failRead: true }); t.after(() => app.dom.window.close()); await tick();
  assert.equal(app.visible('double').length, 2);
  assert.ok(app.document.querySelector('#double button').disabled);
  assert.match(app.document.querySelector('.tpu-error').textContent, /read denied/);
});
test('content script leaves other pages untouched', async t => {
  const app = setup({ url: 'https://my-rasp.tpu.ru/user_101/2026/10/view.html' });
  t.after(() => app.dom.window.close()); await tick();
  assert.equal(app.document.querySelector('.tpu-panel'), null);
  assert.equal(app.messages.length, 0);
});
test('date parsing validates actual dates and supports a year boundary', () => {
  const { dateFrom } = require('../src/extension/content/parser.js');
  assert.equal(dateFrom('31.12.26'), '2026-12-31');
  assert.equal(dateFrom('01.01.27'), '2027-01-01');
  assert.equal(dateFrom('31.02.26'), null);
});
test('recurring rules follow the timetable across weeks while a skip stays on its date', t => {
  const { parse } = require('../src/extension/content/parser.js');
  function readWeek(html, week) {
    const dom = new JSDOM(html, { url: groupUrl('my-rasp', week) });
    t.after(() => dom.window.close());
    const records = parse(dom.window.document.querySelector('table'), '900001');
    return records.flatMap(record => record.blocks.flatMap(block => block.lesson ? [block.lesson] : []));
  }
  const current = readWeek(fixture, 10);
  const next = readWeek(fixture.replace(/\b0([2-5])(?=\.11\.26\b)/g, (_, day) => String(Number(day) + 7).padStart(2, '0')), 11);
  const practice = current.find(item => item.type === 'ПР' && item.teacherIds.includes('101'));
  const hidden = rules.change(rules.emptyState(), 'hide', practice);
  const skipped = rules.change(rules.emptyState(), 'skip', practice);
  assert.deepEqual(current.filter(item => rules.reason(hidden, item)).map(item => item.date), ['2026-11-02', '2026-11-05']);
  assert.deepEqual(next.filter(item => rules.reason(hidden, item)).map(item => item.date), ['2026-11-09', '2026-11-12']);
  assert.deepEqual(current.filter(item => rules.reason(skipped, item)), [practice]);
  assert.equal(next.some(item => rules.reason(skipped, item)), false);
});
test('hiding a teacher under a shared heading leaves the other teacher and subject visible', async t => {
  const app = setup();
  t.after(() => app.dom.window.close()); await tick();
  assert.equal(app.visible('shared-lab').length, 2);
  const [first] = app.visible('shared-lab');
  app.click(first, 'Скрывать всегда');
  app.click(app.document.querySelector('dialog'), 'Скрывать всегда'); await tick();
  const visible = app.visible('shared-lab');
  assert.equal(visible.length, 1);
  assert.match(visible[0].textContent, /Физика/);
  assert.match(visible[0].textContent, /Волкова Е\. А\./);
  assert.equal(visible[0].classList.contains('tpu-divider'), false);
});


test('hidden count uses Russian forms without a schedule total', async t => {
  const app = setup(); t.after(() => app.dom.window.close()); await tick();
  const table = app.document.createElement('table');
  app.document.body.append(table);
  const panel = app.window.TpuFilter.ui.createPanel(table, () => {}, () => {});
  for (const [count, expected] of [[0, 'Скрыто 0 пар'], [1, 'Скрыта 1 пара'], [2, 'Скрыто 2 пары'],
    [5, 'Скрыто 5 пар'], [11, 'Скрыто 11 пар'], [21, 'Скрыта 21 пара'], [22, 'Скрыто 22 пары']]) {
    panel.render(rules.emptyState(), count, false);
    assert.equal(panel.panel.querySelector('.tpu-count').textContent, expected);
  }
  assert.equal(panel.panel.querySelector('.tpu-count').getAttribute('aria-live'), 'polite');
});
test('English locale translates the panel, lesson actions, and hidden badges', async t => {
  const app = setup({ locale: 'en-GB' });
  t.after(() => app.dom.window.close());
  await tick();
  assert.equal(app.document.querySelector('.tpu-panel').lang, 'en');
  assert.equal(app.document.querySelector('.tpu-panel strong').textContent, 'My timetable');
  assert.equal(app.document.querySelector('.tpu-count').textContent, '0 classes hidden');

  const [lesson] = app.visible('double');
  assert.match(lesson.querySelector('summary').getAttribute('aria-label'), /^Configure class: Английский язык/);
  app.click(lesson, 'Skip this class');
  await tick();
  assert.equal(app.document.querySelector('.tpu-count').textContent, '1 class hidden');
  app.toolbarClick();
  app.document.querySelector('.tpu-toggle input').click();
  assert.equal(lesson.querySelector('.tpu-badge').textContent, 'Skipped this class');
  app.click(lesson, 'Restore this class');
  await tick();
  assert.equal(app.document.querySelector('.tpu-count').textContent, '0 classes hidden');
});
test('an unsupported browser locale falls back to Russian', async t => {
  const app = setup({ locale: 'fr' });
  t.after(() => app.dom.window.close());
  await tick();
  assert.equal(app.document.querySelector('.tpu-panel').lang, 'ru');
  assert.equal(app.document.querySelector('.tpu-panel strong').textContent, 'Моё расписание');
});
test('empty cells drop only the subject tint and restore the original style', async t => {
  for (const declaration of ['background-color: rgba(111,189,1,0.3) !important',
    'background-color: rgb(98,130,32)', 'border: 1px solid black']) {
    const html = fixture.replace('id="lecture"', `id="lecture" style="${declaration}"`);
    const app = setup({ html }); t.after(() => app.dom.window.close()); await tick();
    const cell = app.document.querySelector('#lecture');
    const original = cell.style.getPropertyValue('background-color');
    const priority = cell.style.getPropertyPriority('background-color');
    const border = cell.style.border;
    app.click(app.visible('lecture')[0], 'Пропустить пару'); await tick();
    assert.equal(cell.style.getPropertyValue('background-color'), '');
    assert.equal(cell.style.getPropertyPriority('background-color'), '');
    assert.equal(cell.style.border, border);
    app.toolbarClick();
    app.document.querySelector('.tpu-toggle input').click(); await tick();
    assert.equal(cell.style.backgroundColor, original);
    assert.equal(cell.style.getPropertyPriority('background-color'), priority);
    const restore = app.visible('lecture')[0].querySelector('.tpu-restore');
    assert.equal(restore.hidden, false);
    assert.equal(restore.closest('details'), null);
    assert.equal(app.visible('lecture')[0].querySelector('.tpu-actions').hidden, true);
    app.document.querySelector('.tpu-toggle input').click(); await tick();
    assert.equal(cell.style.getPropertyValue('background-color'), '');
    app.document.querySelector('.tpu-toggle input').click(); await tick();
    app.click(app.visible('lecture')[0], 'Вернуть эту пару'); await tick();
    assert.equal(cell.style.backgroundColor, original);
    assert.equal(cell.style.getPropertyPriority('background-color'), priority);
  }
});
test('a hidden lesson keeps the site highlight of the current day', async t => {
  const html = fixture
    .replace('<td class="cell" id="lecture">', '<td class="cell cur-day" id="lecture">')
    .replace('</style>', '.timetable td.cur-day { background-color: rgb(232, 245, 233) !important; }</style>');
  const app = setup({ html }); t.after(() => app.dom.window.close()); await tick();
  const style = app.document.createElement('style');
  style.textContent = readFileSync(join(__dirname, '../src/extension/content/styles.css'), 'utf8');
  app.document.head.append(style);
  const cell = app.document.querySelector('#lecture');
  assert.equal(app.window.getComputedStyle(cell).backgroundColor, 'rgb(232, 245, 233)');
  app.click(app.visible('lecture')[0], 'Пропустить пару'); await tick();
  assert.equal(cell.style.getPropertyValue('background-color'), '');
  assert.equal(app.window.getComputedStyle(cell).backgroundColor, 'rgb(232, 245, 233)');
});
test('successful skip closes the menu and focuses the remaining lesson or full view toggle', async t => {
  const app = setup(); t.after(() => app.dom.window.close()); await tick();
  const first = app.visible('double')[0];
  const button = [...first.querySelectorAll('button')].find(node => node.textContent === 'Пропустить пару');
  first.querySelector('details').open = true;
  button.focus(); button.click(); await tick();
  assert.equal(first.querySelector('details').open, false);
  assert.equal(app.document.activeElement, app.visible('double')[0].querySelector('summary'));
  app.click(app.visible('lecture')[0], 'Пропустить пару'); await tick();
  assert.equal(app.document.activeElement, app.document.querySelector('.timetable'));
  app.toolbarClick();
  assert.equal(app.document.activeElement, app.document.querySelector('.tpu-toggle input'));
  app.document.querySelector('.tpu-toggle input').click(); await tick();
  app.click(app.visible('lecture')[0], 'Вернуть эту пару'); await tick();
  assert.equal(app.document.activeElement, app.visible('lecture')[0].querySelector('summary'));
  app.click(app.visible('lecture')[0], 'Пропустить пару'); await tick();
  assert.equal(app.document.activeElement, app.visible('lecture')[0].querySelector('.tpu-restore'));
});
test('search resolves only TPU group calendars and uses the final ID', async t => {
  const app = setup();
  t.after(() => app.window.close());
  const { search, resolveTarget } = app.window.TpuFilter.sources;
  const row = { text: '8К31', id: '99', url: '/redirect/kalendar.html?hash=abcd', html: '8К31 (<span>ИШИТР - План</span>)' };
  app.window.fetch = async (href, options) => {
    assert.equal(options.mode, 'same-origin');
    assert.equal(new URL(href).searchParams.get('q'), '8К');
    return { ok: true, json: async () => ({ result: [row, { ...row, url: '//other.com' }, { ...row, html: '101' }] }) };
  };
  const choices = await search('8К');
  assert.equal(choices.length, 1);
  app.window.fetch = async () => ({ ok: true, url: groupUrl() });
  assert.equal((await resolveTarget(choices[0])).group, '900001');
  app.window.fetch = async () => ({ ok: true, url: groupUrl('ro-rasp') });
  await assert.rejects(resolveTarget(choices[0]), /unknownGroup/);
});
test('source imports retain room links, omit active markup and recognize teacher consultations only', async t => {
  const app = setup();
  t.after(() => app.window.close());
  const { parser, sources } = app.window.TpuFilter;
  const doc = new app.window.DOMParser().parseFromString(fixture, 'text/html');
  doc.title = 'Расписание для преподавателя «Орлова Татьяна Николаевна» / Расписание ТПУ';
  const table = doc.querySelector('table');
  const label = parser.sourceLabel(doc, true, '101');
  assert.equal(label, 'Орлова Татьяна Николаевна');
  const cell = doc.querySelector('#unknown');
  cell.innerHTML = '<div>Консультация (<b title="Консультация">КС</b>)</div>' +
    '<div><a href="/pomeschenie_1/2026/10/view.html" onclick="bad()">101</a>' +
    '<a href="javascript:bad()">bad</a><img src="bad"><script>bad()</script></div>';
  const items = sources.read(table, { group: '101', teacherPage: true, sourceLabel: label },
    new URL(groupUrl().replace('gruppa_900001', 'user_101')));
  assert.equal(items.length, 1);
  assert.equal(items[0].lesson.subject, 'Консультация');
  assert.equal(items[0].lesson.teacherIds[0], '101');
  assert.equal(items[0].content.querySelector('script, img, [onclick], [href^="javascript"]'), null);
  assert.ok(items[0].content.querySelector('a[href*="pomeschenie_1"]'));
  assert.ok(items[0].content.querySelector('a[href*="user_101"]'));
});
test('picker searches, remembers a successful target and keeps failed saves editable', async t => {
  const app = setup();
  t.after(() => app.window.close());
  await tick();
  app.window.TpuFilter.sources.search = async query => [{ label: query, group: '200' }];
  const lesson = app.visible('lecture')[0];
  app.click(lesson, 'Добавить в расписание');
  const dialog = app.document.querySelector('.tpu-picker');
  const field = dialog.querySelector('input');
  field.value = '8К31';
  field.dispatchEvent(new app.window.Event('input'));
  await new Promise(resolve => setTimeout(resolve, 270));
  app.click(dialog, '8К31');
  app.click(dialog, 'Добавлять всегда');
  await tick();
  assert.ok(!dialog.isConnected);
  assert.equal(app.data.tpuLastTarget.label, '8К31');
  assert.equal((await app.store.get('200')).additions[0].date, undefined);
  app.click(lesson, 'Добавить в расписание');
  await tick();
  assert.equal(app.document.querySelector('.tpu-picker input').value, '8К31');
  const failed = setup({ failWrite: true, data: app.data });
  t.after(() => failed.window.close());
  await tick();
  failed.click(failed.visible('lab')[0], 'Добавить в расписание');
  await tick();
  const picker = failed.document.querySelector('.tpu-picker');
  failed.click(picker, 'Добавить пару');
  await tick();
  assert.match(picker.querySelector('.tpu-error').textContent, /Не удалось/);
  assert.equal(picker.querySelector('input').disabled, false);
});
test('named consultations on archive-filtered pages keep a single linked instructor and room', async t => {
  const url = new URL('https://my-rasp.tpu.ru/user_101/2026/10/view.html?is_archive=0');
  const html = fixture.replace('Неизвестный формат занятия',
    '<div>Консультация  пр. Орлова Т.Н (<b title="Консультация">КС</b>)</div>' +
    '<div>ауд. <a href="/pomeschenie_1/2026/10/view.html?date=05.11.2026">401</a></div>');
  const app = setup({ url: url.href, html });
  t.after(() => app.window.close());
  await tick();
  assert.ok(app.document.querySelector('#unknown .tpu-actions'));
  const doc = new app.window.DOMParser().parseFromString(html, 'text/html');
  const source = { group: '101', teacherPage: true, sourceLabel: 'Орлова Татьяна Николаевна' };
  const [item] = app.window.TpuFilter.sources.read(doc.querySelector('table'), source, url);
  assert.equal(item.content.textContent.match(/Орлова/g).length, 1);
  assert.equal(item.content.querySelector('a[href*="user_101"]').textContent, 'Орлова Т.Н');
  assert.equal(item.content.querySelector('a[href*="pomeschenie_1"]').textContent, '401');
});
test('teacher pages offer addition only on consultations', async t => {
  const html = fixture.replace('Неизвестный формат занятия', '<div>Консультация (<b title="Консультация">КС</b>)</div>');
  const app = setup({ html, url: 'https://ro-rasp.tpu.ru/user_101/2026/10/view.html',
    data: { tpuLastTarget: { group: '200', label: '8К31' } } });
  t.after(() => app.window.close());
  await tick();
  assert.equal(app.document.querySelectorAll('.tpu-actions').length, 1);
  app.click(app.document.querySelector('#unknown'), 'Добавить в расписание');
  await tick();
  app.click(app.document.querySelector('.tpu-picker'), 'Добавить пару');
  await tick();
  const [entry] = (await app.store.get('200')).additions;
  assert.equal(entry.date, '2026-11-05');
  assert.equal(entry.teacherPage, true);
  assert.equal(entry.teacherIds[0], '101');
});
const imported = { group: '200', sourceLabel: '8К31', subject: 'Алгебра', type: 'ПР',
  teacherIds: ['101'], teacherLabel: 'Орлова Т. Н.', date: '2026-11-02', time: '08:30' };
function withImports(t, state, week, html = fixture) {
  const app = setup({ html, data: { 'tpuScheduleFilter:900001': state } });
  t.after(() => app.window.close());
  app.loads = 0;
  app.window.TpuFilter.sources.loadWeek = async () => {
    app.loads++;
    return week.map(item => ({
      lesson: item, content: app.document.createTextNode(item.subject), tint: item.tint || { value: 'rgb(20, 40, 60)', priority: 'important' },
    }));
  };
  return app;
}
test('a live subscription fills a conflict and an empty cell, skips and restores only one class', async t => {
  const state = rules.changeAddition(rules.emptyState(), 'subscribe', imported);
  const next = { ...imported, date: '2026-11-05', time: '12:40' };
  const app = withImports(t, state, [imported, next, { ...next, type: 'ЛК' }]);
  await tick();
  assert.equal(app.loads, 1);
  assert.equal(app.visible('double').length, 3);
  const first = app.visible('double')[2];
  assert.ok(first.classList.contains('tpu-divider'));
  assert.equal(first.querySelector('.tpu-source').textContent, '8К31');
  const empty = app.document.querySelector('tbody tr:last-child td:last-child');
  assert.equal(empty.querySelectorAll('.tpu-lesson').length, 1);
  assert.equal(empty.style.backgroundColor, 'rgb(20, 40, 60)');
  app.click(first, 'Пропустить пару');
  await tick();
  assert.equal(app.visible('double').length, 2);
  assert.equal(empty.querySelector('.tpu-lesson').hidden, false);
  app.toolbarClick();
  app.document.querySelector('.tpu-toggle input').click();
  app.click(first, 'Вернуть эту пару');
  await tick();
  assert.equal(app.visible('double').length, 3);
  app.click(app.document.querySelector('.tpu-added'), 'Отписаться');
  await tick();
  assert.equal(app.visible('double').length, 2);
  assert.equal(empty.textContent, '');
  assert.equal(empty.style.backgroundColor, '');
  assert.equal(app.loads, 1);
});
test('a one-time addition can split and restore a free day without shifting adjacent slots', async t => {
  const item = { ...imported, date: '2026-11-03', time: '10:25' };
  const app = withImports(t, rules.changeAddition(rules.emptyState(), 'add', item), [item, imported]);
  const free = app.document.querySelector('.free-day');
  await tick();
  const table = app.document.querySelector('table');
  assert.equal(table.rows[2].cells[2].querySelector('.tpu-lesson').firstChild.textContent, item.subject);
  assert.equal(table.rows[2].cells[3].id, 'lab');
  assert.equal(app.visible('double').length, 2);
  app.click(table.rows[2].cells[2], 'Убрать пару');
  await tick();
  assert.equal(table.rows[1].cells[2], free);
  assert.equal(free.rowSpan, 3);
  assert.equal(table.rows[2].cells[2].id, 'lab');
});
test('shared classes are deduplicated and source failures leave the native table usable', async t => {
  const item = { ...imported, subject: 'Английский язык' };
  const state = rules.changeAddition(rules.emptyState(), 'subscribe', item);
  const app = withImports(t, state, [item]);
  await tick();
  assert.equal(app.visible('double').length, 2);
  const failed = withImports(t, state, []);
  failed.window.TpuFilter.sources.loadWeek = async () => { throw new Error('offline'); };
  await tick();
  assert.match(failed.document.querySelector('.tpu-error').textContent, /Не все занятия/);
  assert.equal(failed.visible('double').length, 2);
  failed.click(failed.visible('double')[0], 'Пропустить пару');
  await tick();
  assert.equal(failed.visible('double').length, 1);
});
test('removing an addition restores the original tint and preserves unknown timetable content', async t => {
  const occurrence = { ...imported, date: '2026-11-05', time: '12:40' };
  const unknown = { ...occurrence, time: '10:25' };
  const app = withImports(t, rules.changeAddition(rules.emptyState(), 'subscribe', imported), [occurrence, unknown]);
  const empty = app.document.querySelector('tbody tr:last-child td:last-child');
  empty.style.setProperty('background-color', 'red', 'important');
  await tick();
  assert.equal(app.document.querySelector('#unknown').textContent, 'Неизвестный формат занятия');
  assert.equal(empty.style.backgroundColor, 'rgb(20, 40, 60)');
  app.click(empty, 'Отписаться');
  await tick();
  assert.equal(empty.style.backgroundColor, 'red');
  assert.equal(empty.style.getPropertyPriority('background-color'), 'important');
});
test('a stalled group redirect times out without locking the dialog or saving', async t => {
  const app = setup();
  t.after(() => app.window.close());
  await tick();
  const timers = new Map();
  app.window.setTimeout = (fn, delay) => { timers.set(delay, fn); return delay; };
  app.window.clearTimeout = id => timers.delete(id);
  app.window.TpuFilter.sources.search = async () => [{ label: '8К31', path: '/redirect/kalendar.html?hash=abcd' }];
  app.window.fetch = (_, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('timeout')));
  });
  app.click(app.visible('lecture')[0], 'Добавить в расписание');
  const dialog = app.document.querySelector('.tpu-picker');
  const input = dialog.querySelector('input');
  input.value = '8К';
  input.dispatchEvent(new app.window.Event('input'));
  await timers.get(250)();
  app.click(dialog, '8К31');
  app.click(dialog, 'Добавлять всегда');
  assert.equal(input.disabled, true);
  timers.get(12000)();
  await tick();
  assert.equal(input.disabled, false);
  assert.match(dialog.querySelector('.tpu-error').textContent, /Не удалось/);
  assert.equal(app.data.tpuLastTarget, undefined);
});
test('source weeks wait for decryption but not unrelated resources or window load', async t => {
  const app = setup();
  t.after(() => app.window.close());
  await tick();
  let inspect;
  app.window.setInterval = fn => { inspect = fn; return 42; };
  app.window.clearInterval = id => { if (id === 42) inspect = null; };
  const controller = new app.window.AbortController();
  const result = app.window.TpuFilter.sources.loadWeek(imported, new Set([imported.date]), controller.signal);
  const frame = app.document.querySelector('iframe');
  const doc = frame.contentDocument;
  doc.write(fixture);
  Object.defineProperty(doc, 'readyState', { value: 'interactive' });
  inspect();
  assert.ok(frame.isConnected);
  doc.querySelector('.encrypt').remove();
  inspect();
  assert.ok((await result).some(item => item.lesson.subject === 'Английский язык'));
  assert.equal(frame.isConnected, false);
  assert.equal(inspect, null);
});
test('mixed cells paint each visible lesson and restore the remaining background after edits', async t => {
  const html = fixture.replace('id="lecture"', 'id="lecture" style="background-color: green !important; color: black"');
  const consult = { ...imported, sourceLabel: 'Орлова Татьяна Николаевна', type: 'КС', subject: 'Консультация', teacherPage: true,
    teacherIds: ['200'], date: '2026-11-04', tint: { value: 'rgba(125, 139, 177, 0.3)', priority: 'important' } };
  const app = withImports(t, rules.changeAddition(rules.emptyState(), 'subscribe', consult), [consult], html);
  await tick();
  const cell = app.document.querySelector('#lecture');
  const [native, added] = app.visible('lecture');
  assert.equal(added.querySelector('.tpu-source'), null);
  assert.doesNotMatch(added.querySelector('.tpu-actions').textContent, /Орлова/);
  assert.match(added.querySelector('summary').getAttribute('aria-label'), /Орлова/);
  const checkMixed = () => {
    assert.equal(cell.style.backgroundColor, '');
    assert.equal(native.style.backgroundColor, 'green');
    assert.equal(added.style.backgroundColor, consult.tint.value);
    assert.ok(cell.classList.contains('tpu-mixed'));
    assert.equal(cell.querySelectorAll('.tpu-divider').length, 1);
  };
  checkMixed();
  app.click(native, 'Пропустить пару');
  await tick();
  assert.equal(cell.style.backgroundColor, consult.tint.value);
  assert.equal(added.style.backgroundColor, '');
  assert.equal(cell.querySelector('.tpu-divider'), null);
  app.toolbarClick();
  const toggle = app.document.querySelector('.tpu-toggle input');
  toggle.click();
  checkMixed();
  app.click(native, 'Вернуть эту пару');
  await tick();
  toggle.click();
  app.click(added, 'Пропустить пару');
  await tick();
  assert.equal(cell.style.backgroundColor, 'green');
  assert.equal(cell.style.getPropertyPriority('background-color'), 'important');
  toggle.click();
  checkMixed();
  app.click(app.document.querySelector('.tpu-added'), 'Отписаться');
  await tick();
  assert.equal(cell.style.backgroundColor, 'green');
  assert.equal(cell.style.color, 'black');
  assert.equal(native.style.backgroundColor, '');
  assert.ok(!cell.classList.contains('tpu-mixed'));
});
test('an uncolored addition never inherits a hidden subject tint', async t => {
  const html = fixture.replace('id="lecture"', 'id="lecture" style="background-color: green"');
  const other = { ...imported, date: '2026-11-04', tint: { value: '', priority: '' } };
  const app = withImports(t, rules.changeAddition(rules.emptyState(), 'add', other), [other], html);
  await tick();
  const [native, added] = app.visible('lecture');
  assert.equal(native.style.backgroundColor, 'green');
  assert.equal(added.style.backgroundColor, '');
  app.click(native, 'Пропустить пару');
  await tick();
  assert.equal(app.document.querySelector('#lecture').style.backgroundColor, '');
  assert.equal(added.style.backgroundColor, '');
});
test('a free day stays intact for off-grid additions and returns after the only visible class is skipped', async t => {
  const item = { ...imported, date: '2026-11-03', time: '10:25' };
  const state = rules.changeAddition(rules.emptyState(), 'subscribe', item);
  const invalid = withImports(t, state, [{ ...item, time: '23:00' }]);
  const original = invalid.document.querySelector('.free-day');
  await tick();
  assert.equal(invalid.document.querySelector('.free-day'), original);
  assert.match(invalid.document.querySelector('.tpu-error').textContent, /Не все занятия/);
  const app = withImports(t, state, [item]);
  const free = app.document.querySelector('.free-day');
  const table = app.document.querySelector('table');
  await tick();
  app.click(table.rows[2].cells[2], 'Пропустить пару');
  await tick();
  assert.equal(table.rows[1].cells[2], free);
  assert.equal(table.rows[2].cells[2].id, 'lab');
  assert.equal(app.document.querySelector('.tpu-count').textContent, 'Скрыта 1 пара');
  app.toolbarClick();
  const toggle = app.document.querySelector('.tpu-toggle input');
  toggle.click();
  app.click(table.rows[2].cells[2], 'Вернуть эту пару');
  await tick();
  toggle.click();
  assert.match(table.rows[2].cells[2].textContent, /Алгебра/);
  assert.equal(table.rows[2].cells[3].id, 'lab');
});
test('out-of-order sources retain subscription order, independent colors and open menus', async t => {
  const a = { ...imported, date: '2026-11-04' };
  const b = { ...a, group: '300', subject: 'Геометрия', sourceLabel: '8К32' };
  const state = [a, b].reduce((s, item) => rules.changeAddition(s, 'subscribe', item), rules.emptyState());
  const app = withImports(t, state, [], fixture.replace('id="lecture"', 'id="lecture" style="background-color: green"'));
  const ready = new Map();
  app.window.TpuFilter.sources.loadWeek = source => new Promise(resolve => ready.set(source.group, resolve));
  const resolveWeek = (item, value) => ready.get(item.group)([{ lesson: item,
    content: app.document.createTextNode(item.subject), tint: { value, priority: '' } }]);
  await tick();
  resolveWeek(b, 'blue');
  await tick();
  const [native, second] = app.visible('lecture');
  second.querySelector('details').open = true;
  resolveWeek(a, 'red');
  await tick();
  const visible = app.visible('lecture');
  assert.equal(visible[0], native);
  assert.equal(visible[2], second);
  assert.equal(second.querySelector('details').open, true);
  assert.deepEqual(visible.map(e => e.style.backgroundColor), ['green', 'red', 'blue']);
  assert.equal(app.document.querySelectorAll('#lecture .tpu-divider').length, 2);
  app.click(visible[1], 'Отписаться');
  await tick();
  assert.deepEqual(app.visible('lecture').map(e => e.style.backgroundColor), ['green', 'blue']);
});
test('calendar search tolerates presentation changes and validates timetable links on both hosts', () => {
  const { groupChoice, lessonLink, weekUrl } = globalThis.TpuFilter.site;
  const row = { text: '8К31', url: '/redirect/kalendar.html?hash=abcd' };
  for (const html of ['8К31 (<span>ИШИТР - План</span>)', '8К31 (ИШИТР – <b>План </b>)', '8К31 —&nbsp;План']) {
    assert.equal(groupChoice({ ...row, html }).label, row.text);
  }
  assert.equal(groupChoice({ ...row, html: 'Аудитория 101' }), undefined);
  const base = groupUrl();
  const link = 'https://ro-rasp.tpu.ru/user_101/2026/10/view.html?date=02.11.2026&is_archive=0';
  assert.equal(lessonLink(link + '&extra=1#test', base), link);
  for (const invalid of ['https://other.ru/user_1/view.html', '/user_1/settings', 'javascript:alert(1)',
    'http://my-rasp.tpu.ru/user_101/view.html', '//my-rasp.tpu.ru.evil.test/user_1/view.html']) {
    assert.equal(lessonLink(invalid, base), undefined);
  }
  assert.equal(weekUrl('user_101', new URL(base + '?date=02.11.2026')).pathname, '/user_101/2026/10/view.html');
  assert.throws(() => weekUrl('../other', new URL(base)));
});
test('a replaced cell is parsed again and reused native nodes follow their new date', async t => {
  const app = setup();
  t.after(() => app.window.close());
  await tick();
  const cell = app.document.querySelector('#lecture');
  const next = new app.window.DOMParser().parseFromString(fixture, 'text/html').querySelector('#lab');
  cell.replaceChildren(...next.childNodes);
  await tick();
  assert.equal(app.visible('lecture').length, 1);
  assert.match(cell.querySelector('summary').getAttribute('aria-label'), /ЛБ/);
  app.document.querySelectorAll('th')[3].textContent = '11.11.26';
  await tick();
  app.click(cell, 'Пропустить пару');
  await tick();
  const update = app.messages.find(message => message.kind === 'tpu:update');
  assert.equal(update.lesson.type, 'ЛБ');
  assert.equal(update.lesson.date, '2026-11-11');
  assert.equal(update.lesson.time, '08:30');
});
test('reusing a table for a new week cancels pending imports and ignores stale completions', async t => {
  const state = rules.changeAddition(rules.emptyState(), 'subscribe', imported);
  const app = withImports(t, state, []);
  const loads = [];
  app.window.TpuFilter.sources.loadWeek = (source, dates, signal) =>
    new Promise(resolve => loads.push({ dates, signal, resolve }));
  await tick();
  assert.equal(loads.length, 1);
  const headers = app.document.querySelectorAll('th');
  for (let i = 1; i < headers.length; i++) headers[i].textContent = String(i + 8).padStart(2, '0') + '.11.26';
  await tick();
  assert.equal(loads.length, 2);
  assert.equal(loads[0].signal.aborted, true);
  assert.ok(loads[1].dates.has('2026-11-09'));
  const current = { ...imported, date: '2026-11-09' };
  loads[1].resolve([{ lesson: current, content: app.document.createTextNode('current'), tint: { value: 'blue' } }]);
  await tick();
  loads[0].resolve([]);
  await tick();
  assert.equal(app.visible('double').length, 3);
  assert.match(app.visible('double')[2].textContent, /current/);
});
