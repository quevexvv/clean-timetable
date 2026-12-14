(() => {
  const { parser, rules, sources, ui } = globalThis.TpuFilter;

  // A free day is a single cell spanning every time slot. Keep it intact for restoration.
  function splitDay(table, grid, first) {
    const { cell, column, rowIndex } = first;
    const cells = [];
    for (let index = rowIndex; index < rowIndex + cell.rowSpan; index++) {
      const row = table.rows[index];
      const next = grid.find(slot => slot.rowIndex === index && slot.column > column);
      const part = ui.element('td', 'cell');
      for (const name of ['cur-day', 'hidden-xs']) part.classList.toggle(name, cell.classList.contains(name));
      if (index === rowIndex) cell.replaceWith(part);
      else row.insertBefore(part, next?.cell || null);
      cells.push(part);
    }
    return () => {
      cells[0].replaceWith(cell);
      for (const part of cells.slice(1)) part.remove();
    };
  }
  function create(table, render) {
    const weeks = new Map();
    const pending = new Map();
    const failures = new Set();
    const days = new Map();
    function load(entries, dates) {
      const need = new Map(entries.filter(entry => !entry.date || dates.has(entry.date))
        .map(entry => [rules.sourceId(entry), entry]));
      for (const id of [...weeks.keys(), ...pending.keys(), ...failures]) {
        if (need.has(id)) continue;
        pending.get(id)?.abort();
        pending.delete(id);
        failures.delete(id);
        weeks.delete(id);
      }
      for (const [id, source] of need) {
        if (pending.size >= 2) break;
        if (weeks.has(id) || pending.has(id) || failures.has(id)) continue;
        const controller = new AbortController();
        pending.set(id, controller);
        sources.loadWeek(source, dates, controller.signal).then(
          items => { if (!controller.signal.aborted) weeks.set(id, items); },
          () => { if (!controller.signal.aborted) failures.add(id); },
        ).finally(() => {
          if (controller.signal.aborted) return;
          pending.delete(id);
          render();
        });
      }
    }
    function sync(entries, records, controls) {
      if (!entries.length && !weeks.size && !pending.size && !failures.size && !days.size) return true;
      let grid = parser.grid(table);
      const dates = new Set(grid.map(slot => slot.date));
      load(entries, dates);
      const native = records.flatMap(record => record.entries.filter(e => !e.addition && e.lesson).map(e => e.lesson));
      const selected = rules.selectAdditions(entries, weeks, native);
      const active = new Map(selected.map(({ item, entry }) => [item, entry]));
      for (const record of [...records]) {
        record.entries = record.entries.filter(entry => {
          if (!entry.addition) return true;
          if (active.has(entry.item) && !!active.get(entry.item).date === !!entry.addition.date) {
            entry.addition = active.get(entry.item);
            active.delete(entry.item);
            return true;
          }
          entry.wrapper.remove();
          return false;
        });
        if (record.extra && !record.entries.length) {
          record.container.remove();
          record.cell.classList.remove('tpu-empty');
          record.cell.style.setProperty('background-color', record.background.value, record.background.priority);
          records.splice(records.indexOf(record), 1);
        }
      }
      const occupied = new Set(selected.map(({ item }) => item.lesson.date));
      for (const [date, restore] of days) {
        if (!occupied.has(date)) {
          restore();
          days.delete(date);
          grid = parser.grid(table);
        }
      }
      let complete = !failures.size;
      for (const [item, addition] of active) {
        const { lesson, content, color } = item;
        if (!dates.has(lesson.date)) continue;
        const first = grid.find(slot => slot.date === lesson.date);
        if (first.cell.matches('.free-day') && first.rowIndex + first.cell.rowSpan <= table.rows.length) {
          days.set(lesson.date, splitDay(table, grid, first));
          grid = parser.grid(table);
        }
        const cell = grid.find(slot => rules.slot(slot) === rules.slot(lesson))?.cell;
        if (!cell?.matches('td.cell')) { complete = false; continue; }
        if (cell.querySelector('.encrypt')) continue;
        let record = records.find(candidate => candidate.cell === cell);
        if (!record) {
          // Don't recolor or obscure unrecognized native content.
          if (cell.textContent.trim() || cell.children.length) { complete = false; continue; }
          const container = ui.element('div', 'tpu-cell');
          cell.append(container);
          record = { cell, container, extra: true, entries: [], background: {
            value: cell.style.backgroundColor, priority: cell.style.getPropertyPriority('background-color'),
          } };
          records.push(record);
        }
        const wrapper = ui.element('div', 'tpu-lesson');
        wrapper.append(content.cloneNode(true));
        record.container.append(wrapper);
        record.entries.push({ wrapper, lesson, item, addition, color, controls: controls(lesson, wrapper, addition) });
      }
      return complete;
    }
    function dispose() {
      for (const controller of pending.values()) controller.abort();
    }
    return { sync, dispose };
  }
  globalThis.TpuFilter.additions = { create };
})();
