(() => {
  const { ui, parser, site, sources } = globalThis.TpuFilter;
  const t = browser.i18n.getMessage.bind(browser.i18n);
  const group = site.groupId(location);
  const teacher = site.teacherPageId(location);

  function open(lesson, menu) {
    const dialog = ui.element('dialog', 'tpu-dialog tpu-picker');
    dialog.lang = t('locale');
    dialog.setAttribute('aria-labelledby', 'tpu-picker-title');
    const title = ui.element('h3', '', t('addToTimetable'));
    title.id = 'tpu-picker-title';
    const input = ui.element('input', 'tpu-search');
    input.type = 'search';
    input.autocomplete = 'off';
    input.placeholder = t('groupNumber');
    input.setAttribute('aria-label', input.placeholder);
    input.maxLength = 100;
    const results = ui.element('div', 'tpu-results');
    const status = ui.element('div', 'tpu-error');
    status.setAttribute('role', 'status');
    const subscribe = ui.button(t('alwaysAdd'), () => save('subscribe'));
    const once = ui.button(t('addLesson'), () => save('add'));
    const cancel = ui.button(t('cancel'), () => dialog.close());
    let selected;
    let timer;
    let request;
    let edited = false;
    function select(choice) {
      selected = choice;
      subscribe.disabled = once.disabled = !choice;
      results.replaceChildren();
      status.textContent = '';
      if (choice) input.value = choice.label;
    }
    function stop() {
      clearTimeout(timer);
      request?.abort();
    }
    input.addEventListener('focus', () => input.select());
    input.addEventListener('input', () => {
      edited = true;
      stop();
      select(null);
      const query = input.value.trim();
      if (!query) return;
      request = new AbortController();
      const { signal } = request;
      timer = setTimeout(async () => {
        const timeout = setTimeout(() => {
          request.abort();
          status.textContent = t('searchFailed');
        }, 12000);
        signal.addEventListener('abort', () => clearTimeout(timeout), { once: true });
        try {
          const choices = await sources.search(query, signal);
          if (signal.aborted) return;
          if (!choices.length) status.textContent = t('noGroups');
          for (const choice of choices) {
            results.append(ui.button(choice.label, () => { select(choice); subscribe.focus(); }));
          }
        } catch {
          if (!signal.aborted) status.textContent = t('searchFailed');
        } finally {
          clearTimeout(timeout);
        }
      }, 250);
    });
    input.addEventListener('keydown', event => {
      if (event.key === 'ArrowDown' || event.key === 'Enter') {
        event.preventDefault();
        if (event.key === 'Enter') results.firstElementChild?.click();
        else results.firstElementChild?.focus();
      }
    });
    async function save(action) {
      if (!selected || input.disabled) return;
      input.disabled = subscribe.disabled = once.disabled = cancel.disabled = true;
      status.textContent = '';
      request = new AbortController();
      const timeout = setTimeout(() => request.abort(), 12000);
      try {
        const target = await sources.resolveTarget(selected, request.signal);
        if (target.group === group) {
          select(null);
          status.textContent = t('sameGroup');
          return;
        }
        const response = await browser.runtime.sendMessage({ kind: 'tpu:add', action, target,
          lesson: { ...lesson, sourceLabel: parser.sourceLabel(document, teacher, lesson.group) } });
        if (!response?.saved) throw new Error(response?.error || t('backgroundUnavailable'));
        dialog.close();
        menu.open = false;
        menu.querySelector('summary').focus();
      } catch {
        status.textContent = t('addFailed');
      } finally {
        clearTimeout(timeout);
        input.disabled = cancel.disabled = false;
        subscribe.disabled = once.disabled = !selected;
      }
    }
    dialog.addEventListener('cancel', event => { if (input.disabled) event.preventDefault(); });
    dialog.addEventListener('close', () => { stop(); dialog.remove(); });
    dialog.append(title, input, results, status, subscribe, once, cancel);
    document.body.append(dialog);
    select(null);
    dialog.showModal();
    input.focus();
    browser.storage.local.get('tpuLastTarget').then(({ tpuLastTarget: target }) => {
      if (!edited && dialog.open && target && target.group !== group) {
        select(target);
        input.select();
      }
    }).catch(() => { if (!edited) status.textContent = t('targetReadFailed'); });
  }
  function addButton(lesson, menu) {
    return ui.button(t('addToTimetable'), () => open(lesson, menu));
  }
  function consultations() {
    const label = parser.sourceLabel(document, true, teacher);
    function scan() {
      const table = document.querySelector('table.timetable');
      if (!table) return;
      for (const { cell, blocks } of parser.parse(table, teacher, { id: teacher, label })) {
        for (const { lesson, nodes } of blocks) {
          if (!lesson || nodes.some(node => node.classList?.contains('tpu-actions'))) continue;
          const menu = ui.element('details', 'tpu-actions');
          menu.lang = t('locale');
          const actions = ui.element('div', 'tpu-action-buttons');
          actions.append(addButton(lesson, menu));
          menu.append(ui.element('summary', '', t('configure')), actions);
          cell.insertBefore(menu, nodes.at(-1).nextSibling);
        }
      }
    }
    scan();
    new MutationObserver(changes => {
      if (changes.some(change => change.target.closest?.('table.timetable') ||
          [...change.addedNodes].some(node => node.matches?.('table.timetable') || node.querySelector?.('table.timetable')))) scan();
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  }
  globalThis.TpuFilter.picker = { addButton, consultations };
})();
