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
  function append(record, nodes, lesson, controls, item, addition) {
    const wrapper = ui.element('div', 'tpu-lesson');
    wrapper.append(...nodes);
    record.container.append(wrapper);
    const actions = lesson ? controls(lesson, wrapper, addition) : null;
    record.entries.push({ wrapper, lesson, item, addition, controls: actions,
      tint: item ? item.tint : record.background });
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
  globalThis.TpuFilter.cells = { tint, create, append, paint, release };
})();
