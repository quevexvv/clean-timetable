(() => {
  const { parser, rules, sources, ui, cells } = globalThis.TpuFilter;

  // A free day is a single cell spanning every time slot. Keep it intact for restoration.
  function splitDay(table, grid, first) {
    const { cell, column, rowIndex } = first;
    const parts = [];
    for (let index = rowIndex; index < rowIndex + cell.rowSpan; index++) {
      const row = table.rows[index];
      const next = grid.find(slot => slot.rowIndex === index && slot.column > column);
      const part = ui.element('td', 'cell');
      part.classList.add(...cell.classList);
      part.classList.remove('free-day');
      if (index === rowIndex) cell.replaceWith(part);
      else row.insertBefore(part, next?.cell || null);
      parts.push(part);
    }
    return () => {
      parts[0].replaceWith(cell);
      for (const part of parts.slice(1)) part.remove();
    };
  }
  function create(table, render) {
    const weeks = new Map();
    const pending = new Map();
    const failures = new Set();
    const days = new Map();
    let week;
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
    function sync(entries, records, controls, full) {
      if (!entries.length && !weeks.size && !pending.size && !failures.size && !days.size) return { complete: true, hidden: 0 };
      let grid = parser.grid(table);
      const dates = new Set(grid.map(slot => slot.date));
      const nextWeek = JSON.stringify([location.pathname, ...dates]);
      if (week !== nextWeek) {
        dispose();
        week = nextWeek;
      }
      if (dates.size) load(entries, dates);
      const native = records.flatMap(record => record.entries.filter(e => !e.addition && e.lesson).map(e => e.lesson));
      const selected = rules.selectAdditions(entries, weeks, native)
        .filter(({ item }) => dates.has(item.lesson.date));
      const occupied = new Set(selected.filter(choice => full || !choice.skipped).map(({ item }) => item.lesson.date));
      for (const [date, restore] of days) {
        if (!occupied.has(date)) {
          restore();
          days.delete(date);
          grid = parser.grid(table);
        }
      }
      let complete = !failures.size;
      const placements = new Map();
      for (const choice of selected) {
        const { lesson } = choice.item;
        const first = grid.find(slot => slot.date === lesson.date);
        if (first.cell.matches('.free-day')) {
          if (!full && choice.skipped) continue;
          const end = first.rowIndex + first.cell.rowSpan;
          const rows = [...table.rows].slice(first.rowIndex, end);
          if (end > table.rows.length || !rows.some(row => parser.rowTime(row) === lesson.time)) {
            complete = false;
            continue;
          }
          days.set(lesson.date, splitDay(table, grid, first));
          grid = parser.grid(table);
        }
        const cell = grid.find(slot => rules.slot(slot) === rules.slot(lesson))?.cell;
        if (!cell?.matches('td.cell')) { complete = false; continue; }
        if (cell.querySelector('.encrypt')) continue;
        if (!placements.has(cell)) placements.set(cell, []);
        placements.get(cell).push(choice);
      }
      for (const record of [...records]) {
        const choices = placements.get(record.cell);
        if (choices || record.entries.some(entry => entry.addition)) {
          cells.reconcile(record, choices || [], controls);
          placements.delete(record.cell);
        }
        if (record.extra && !record.entries.length) {
          cells.release(record);
          records.splice(records.indexOf(record), 1);
        }
      }
      for (const [cell, choices] of placements) {
        // Don't recolor or obscure unrecognized native content.
        if (cell.textContent.trim() || cell.children.length) { complete = false; continue; }
        const record = cells.create(cell);
        record.extra = true;
        cells.reconcile(record, choices, controls);
        cell.append(record.container);
        records.push(record);
      }
      return { complete, hidden: selected.filter(choice => choice.skipped).length };
    }
    function dispose() {
      for (const controller of pending.values()) controller.abort();
      pending.clear();
      failures.clear();
      weeks.clear();
    }
    return { sync, dispose };
  }
  globalThis.TpuFilter.additions = { create };
})();
