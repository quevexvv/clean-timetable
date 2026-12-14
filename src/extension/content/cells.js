(() => {
  const { ui } = globalThis.TpuFilter;
  function tint(cell) {
    return { value: cell.style.backgroundColor, priority: cell.style.getPropertyPriority('background-color') };
  }
  function setTint(element, color) {
    if (color?.value) element.style.setProperty('background-color', color.value, color.priority);
    else element.style.removeProperty('background-color');
  }
  function create(cell) {
    return { cell, container: ui.element('div', 'tpu-cell'), entries: [], background: tint(cell) };
  }
  function makeEntry(nodes, lesson, controls, tint, addition) {
    const wrapper = ui.element('div', 'tpu-lesson');
    wrapper.append(...nodes);
    const actions = lesson ? controls(lesson, wrapper, addition) : null;
    return { wrapper, lesson, controls: actions, tint };
  }
  function append(record, nodes, lesson, controls) {
    const entry = makeEntry(nodes, lesson, controls, record.background);
    record.entries.push(entry);
    record.container.append(entry.wrapper);
  }
  function reconcile(record, choices, controls) {
    // Keep native nodes and open menus intact as source weeks arrive out of order.
    const retained = new Map(record.entries.filter(e => e.item).map(e => [e.item, e]));
    const entries = record.entries.filter(e => !e.item);
    for (const { item, entry: addition, skipped } of choices) {
      let entry = retained.get(item);
      if (entry && !!entry.addition.date === !!addition.date) {
        retained.delete(item);
      } else {
        entry = makeEntry([item.content.cloneNode(true)], item.lesson, controls, item.tint, addition);
      }
      Object.assign(entry, { item, addition, skipped });
      entries.push(entry);
    }
    for (const entry of retained.values()) entry.wrapper.remove();
    entries.forEach(({ wrapper }, index) => {
      const current = record.container.children[index];
      if (current !== wrapper) record.container.insertBefore(wrapper, current || null);
    });
    record.entries = entries;
  }
  function paint({ cell, entries }) {
    const visible = entries.filter(entry => !entry.wrapper.hidden);
    const first = visible[0];
    const mixed = visible.some(entry => entry.tint.value !== first.tint.value);
    cell.classList.toggle('tpu-empty', !first);
    cell.classList.toggle('tpu-mixed', mixed);
    // Keep a single native tint on the cell. Never layer translucent subject colors.
    setTint(cell, mixed ? null : first?.tint);
    for (const entry of entries) {
      entry.wrapper.classList.toggle('tpu-divider', !entry.wrapper.hidden && entry !== first);
      setTint(entry.wrapper, mixed && !entry.wrapper.hidden ? entry.tint : null);
    }
  }
  function release({ container, cell, background }) {
    container.remove();
    cell.classList.remove('tpu-empty', 'tpu-mixed');
    setTint(cell, background);
  }
  globalThis.TpuFilter.cells = { tint, create, append, reconcile, paint, release };
})();
