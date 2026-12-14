(() => {
  const { createStore, rules, site } = globalThis.TpuFilter;
  const t = browser.i18n.getMessage.bind(browser.i18n);
  const store = createStore(browser.storage.local);
  browser.action.onClicked.addListener(async tab => {
    const tabId = tab?.id;
    if (tabId === undefined) return;
    const response = await browser.tabs.sendMessage(tabId, { kind: 'tpu:toggle-panel' }, { frameId: 0 })
      .catch(() => undefined);
    const handled = response?.handled === true;
    try {
      await Promise.all([
        browser.action.setBadgeText({ tabId, text: handled ? '' : '!' }),
        browser.action.setTitle({ tabId, title: t(handled ? 'togglePanel' : 'panelUnavailable') }),
      ]);
    } catch {
      // The tab can close before the toolbar can be updated.
    }
  });
  browser.runtime.onMessage.addListener((message, sender) => {
    if (!message || !['tpu:get', 'tpu:update', 'tpu:add', 'tpu:edit-addition'].includes(message.kind)) return undefined;
    return (async () => {
      try {
        const url = new URL(sender.url);
        const group = site.groupId(url);
        const teacher = site.teacherPageId(url);
        if (sender.id !== browser.runtime.id || (!group && !(teacher && message.kind === 'tpu:add'))) {
          throw new rules.RuleError('groupPageOnly');
        }
        const { target, action, lesson } = message;
        if (message.kind === 'tpu:add') {
          if (!['subscribe', 'add'].includes(action) || !target || typeof target.group !== 'string' ||
              !/^\d+$/.test(target.group) || target.group === group || typeof target.label !== 'string' ||
              !target.label.trim() || target.label.length > 200 || lesson.group !== (group || teacher) ||
              (teacher && (lesson.type !== 'КС' || lesson.teacherIds.length !== 1 || lesson.teacherIds[0] !== teacher))) {
            throw new rules.RuleError('groupMismatch');
          }
          await store.add(target, action, { ...lesson, teacherPage: Boolean(teacher) });
          return { saved: true };
        }
        if (message.kind === 'tpu:edit-addition') {
          if (!['remove', 'skip', 'restore'].includes(action)) throw new rules.RuleError('unknownAction');
          return { state: await store.editAddition(group, action, lesson) };
        }
        const state = message.kind === 'tpu:get' ? await store.get(group) :
          await store.update(group, message.action, message.lesson);
        return { state };
      } catch (error) {
        return { error: t('rulesNotSaved', rules.errorMessage(error, t)) };
      }
    })();
  });
})();
