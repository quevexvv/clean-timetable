(() => {
  const { rules, parser, ui, site, picker, additions } = globalThis.TpuFilter;
  const group = site.groupId(location);
  if (globalThis.TpuFilter.started) return;
  if (!group) {
    if (site.teacherPageId(location)) {
      globalThis.TpuFilter.started = true;
      picker.consultations();
    }
    return;
  }
  const t = browser.i18n.getMessage.bind(browser.i18n);
  const locale = t('locale');
  globalThis.TpuFilter.started = true;
  let state = rules.emptyState();
  let full = false;
  let busy = false;
  let ready = false;
  let panel;
  let panelVisible = false;
  let panelMessage = t('loadingRules');
  let table;
  let imports;
  let records = [];
  let refreshVersion = 0;
  function setPanelVisible(visible) {
    panelVisible = visible;
    if (panel) panel.panel.hidden = !visible;
  }
  function showError(message) {
    panelMessage = message;
    setPanelVisible(true);
  }
  function focusTable() {
    table.tabIndex = -1;
    table.focus();
  }
  async function request(message) {
    const response = await browser.runtime.sendMessage(message);
    if (!response || response.error) throw new Error(response?.error || t('backgroundUnavailable'));
    return rules.validateState(response.state);
  }
  async function refresh() {
    const version = ++refreshVersion;
    try {
      const next = await request({ kind: 'tpu:get' });
      if (version !== refreshVersion) return;
      state = next;
      ready = true;
      panelMessage = '';
      render();
    } catch (error) {
      if (version !== refreshVersion) return;
      ready = false;
      showError(t('readFailed', rules.errorMessage(error, t)));
      render();
    }
  }
  async function act(action, item, imported = false) {
    if (busy || !ready) return;
    const origin = records.find(record => record.entries.some(entry => entry.lesson === item));
    let saved = false;
    busy = true;
    render();
    try {
      state = await request({ kind: imported ? 'tpu:edit-addition' : 'tpu:update', action, lesson: item });
      panelMessage = '';
      saved = true;
      for (const entry of origin?.entries || []) {
        if (entry.controls) entry.controls.bar.open = false;
      }
    } catch (error) {
      showError(t('writeFailed', rules.errorMessage(error, t)));
    } finally {
      busy = false;
      render();
      if (saved && origin) {
        const target = origin.entries.find(entry => entry.lesson === item && !entry.wrapper.hidden) ||
          origin.entries.find(entry => entry.controls && !entry.wrapper.hidden);
        if (target?.wrapper.isConnected) {
          const control = target.controls.bar.hidden ? target.controls.restore : target.controls.bar.querySelector('summary');
          control.focus();
        } else if (panelVisible) panel.focusToggle();
        else focusTable();
      }
    }
  }
  function controls(item, wrapper, addition) {
    const bar = ui.element('details', 'tpu-actions');
    const summary = ui.element('summary', '', t('configure'));
    summary.setAttribute('aria-label', t('configureLesson', ui.label(item)));
    const buttons = ui.element('div', 'tpu-action-buttons');
    const skip = ui.button(t('skipLesson'), () => act('skip', item, !!addition));
    const restore = ui.button(t('restoreLesson'), () => act('restore', item, !!addition));
    if (addition) {
      buttons.append(ui.element('small', 'tpu-source', addition.sourceLabel));
      if (!addition.date) buttons.append(skip);
      buttons.append(ui.button(t(addition.date ? 'removeLesson' : 'unsubscribe'), () => act('remove', addition, true)));
    } else {
      const hide = ui.button(t('alwaysHide'), () => panel.confirm(item, () => act('hide', item)));
      hide.title = t('onlyThisLesson', ui.label(item));
      buttons.append(hide, skip, picker.addButton(item, bar));
    }
    restore.classList.add('tpu-restore');
    const badge = ui.element('span', 'tpu-badge');
    bar.lang = badge.lang = restore.lang = locale;
    bar.append(summary, buttons);
    wrapper.append(badge, bar, restore);
    return { bar, actions: [...buttons.querySelectorAll('button')], restore, badge };
  }
  function prepare() {
    records = records.filter(record => table.contains(record.cell));
    for (const { cell, blocks } of parser.parse(table, group)) {
      cell.dataset.tpuPrepared = 'true';
      const container = ui.element('div', 'tpu-cell');
      const entries = blocks.map(({ nodes, lesson, inheritedHeading }) => {
        const wrapper = ui.element('div', 'tpu-lesson');
        if (inheritedHeading) wrapper.append(inheritedHeading.cloneNode(true));
        wrapper.append(...nodes);
        container.append(wrapper);
        return { wrapper, lesson, controls: lesson ? controls(lesson, wrapper) : null };
      });
      // Move the original nodes rather than cloning links or replacing their listeners.
      cell.replaceChildren(container);
      records.push({ cell, container, entries, background: {
        value: cell.style.getPropertyValue('background-color'), priority: cell.style.getPropertyPriority('background-color'),
      } });
    }
    render();
  }
  function render() {
    if (!panel) return;
    const complete = imports.sync(state.additions || [], records, controls);
    if (!complete) setPanelVisible(true);
    let hiddenCount = 0;
    for (const { cell, entries, background } of records) {
      let visible = 0;
      let tint;
      for (const entry of entries) {
        let reason = '';
        if (entry.lesson && ready) {
          if (entry.addition) {
            if (entry.addition.skipped.includes(rules.slot(entry.lesson))) reason = 'skippedLesson';
          } else reason = rules.reason(state, entry.lesson);
        }
        entry.wrapper.hidden = Boolean(reason) && !full;
        entry.wrapper.classList.toggle('tpu-is-hidden', Boolean(reason));
        entry.wrapper.classList.toggle('tpu-divider', !entry.wrapper.hidden && visible > 0);
        if (!entry.wrapper.hidden) {
          if (!visible) tint = entry.color ? { value: entry.color, priority: 'important' } : background;
          visible++;
        }
        if (!entry.lesson) continue;
        if (reason) hiddenCount++;
        const { bar, actions, restore, badge } = entry.controls;
        bar.hidden = Boolean(reason);
        for (const action of actions) action.hidden = Boolean(reason);
        restore.hidden = !reason;
        badge.textContent = reason ? t(reason) : '';
        badge.hidden = !reason;
        for (const node of [...actions, restore]) node.disabled = busy || !ready;
      }
      cell.classList.toggle('tpu-empty', visible === 0);
      // Subject tints are inline !important. Remove only that declaration so the
      // site's own cell styling, such as today's column, stays visible.
      if (tint?.value) {
        cell.style.setProperty('background-color', tint.value, tint.priority);
      } else {
        cell.style.removeProperty('background-color');
      }
    }
    panel.render(state, hiddenCount, full);
    panel.error(panelMessage || (complete ? '' : t('sourceFailed')));
    for (const node of panel.panel.querySelectorAll('.tpu-rule button')) node.disabled = busy || !ready;
  }
  let scheduled = false;
  function scan() {
    scheduled = false;
    const next = document.querySelector('#raspisanie-table table.timetable, table.timetable');
    if (!next) return;
    if (next !== table) {
      panel?.remove();
      imports?.dispose();
      table = next;
      imports = additions.create(table, render);
      records = [];
      panel = ui.createPanel(table, value => { full = value; render(); }, item => act('unhide', item),
        entry => act('remove', entry, true));
      panel.panel.hidden = !panelVisible;
    }
    prepare();
  }
  function schedule(mutations) {
    // Ignore mutations made by our own UI; observe delayed decryption and table replacement.
    const relevant = mutations.some(mutation => {
      const element = mutation.target.nodeType === 1 ? mutation.target : mutation.target.parentElement;
      return !element?.closest('.tpu-panel, .tpu-dialog, .tpu-cell') &&
        (element?.closest('#raspisanie-table, .timetable') ||
         [...mutation.addedNodes].some(node => node.nodeType === 1 &&
           (node.matches?.('#raspisanie-table, .timetable') || node.querySelector?.('.timetable'))));
    });
    if (relevant && !scheduled) {
      scheduled = true;
      queueMicrotask(scan);
    }
  }
  new MutationObserver(schedule).observe(document.body, {
    childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ['class', 'title'],
  });
  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.kind !== 'tpu:toggle-panel' || sender.id !== browser.runtime.id) return;
    if (!table?.isConnected || !panel?.panel.isConnected) {
      sendResponse({ handled: false });
      return;
    }
    const hadFocus = panel.panel.contains(document.activeElement);
    setPanelVisible(!panelVisible);
    if (panelVisible) panel.focusToggle();
    else if (hadFocus) focusTable();
    sendResponse({ handled: true });
  });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[`tpuScheduleFilter:${group}`]) refresh();
  });
  scan();
  refresh();
})();
