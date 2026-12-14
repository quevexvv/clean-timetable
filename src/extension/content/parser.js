(() => {
  const { normalize, consultationType } = globalThis.TpuFilter.rules;
  const { teacherId } = globalThis.TpuFilter.site;
  const subjectSelector = 'span[data-title], a[data-encrypt], span[title]';
  const consultationLabel = 'Консультация';
  function isConsultation(node) {
    return !!node && normalize(node.textContent) === consultationType &&
      normalize(node.title).toLocaleLowerCase('ru') === consultationLabel.toLocaleLowerCase('ru');
  }
  function dateFrom(text) {
    const match = /\b(\d{2})\.(\d{2})\.(\d{4}|\d{2})\b/.exec(text);
    if (!match) return null;
    const year = match[3].length === 2 ? `20${match[3]}` : match[3];
    const iso = `${year}-${match[2]}-${match[1]}`;
    const parsed = new Date(`${iso}T00:00:00Z`);
    return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === iso ? iso : null;
  }
  function chunks(cell) {
    const result = [[]];
    for (const node of cell.childNodes) {
      if (node.nodeType === 1 && node.tagName === 'HR') result.push([]);
      else result.at(-1).push(node);
    }
    return result.filter(nodes => nodes.some(node => node.textContent.trim() || node.nodeType === 1));
  }
  function readLesson(nodes, context, previous, teacher) {
    const elements = nodes.filter(node => node.nodeType === 1);
    const find = selector => elements.flatMap(element => [
      ...(element.matches(selector) ? [element] : []), ...element.querySelectorAll(selector),
    ]);
    // The site decrypts names after load; never key a rule on encrypted or empty text.
    if (find('.encrypt').length) return null;
    const typeNode = find('b[title]')[0];
    const consultation = isConsultation(typeNode);
    if (teacher && !consultation) return null;
    const subjectNode = find(subjectSelector)[0];
    const teachers = teacher ? [teacher] : find('a[href]').flatMap(anchor => {
      const id = teacherId(anchor.getAttribute('href'), anchor.baseURI);
      return id ? [{ id, label: normalize(anchor.textContent) }] : [];
    });
    // TPU also separates teachers under one shared subject/type heading with an hr.
    const inherit = !subjectNode && teachers.length > 0 && previous;
    const fallback = consultation ? consultationLabel : inherit ? previous.subject : '';
    const subject = normalize(subjectNode?.getAttribute('title') || subjectNode?.textContent || fallback);
    const type = normalize(typeNode?.textContent || (inherit ? previous.type : ''));
    if (!subject || subject === '-' || !type || !context.date || !context.time) return null;
    return {
      ...context, subject, type,
      teacherIds: [...new Set(teachers.map(teacher => teacher.id))].sort(),
      teacherLabel: teachers.map(teacher => teacher.label).join(', '),
    };
  }
  function sourceLabel(doc, teacher, id) {
    const title = normalize(doc.title);
    const label = teacher ? /преподавателя «([^»]+)»/i.exec(title) : /группы ([^/]+)/i.exec(title);
    return normalize(label?.[1] || id).slice(0, 200);
  }
  function rowTime(row) {
    return /\b([012]\d:[0-5]\d)\b/.exec(row.cells[0]?.getAttribute('title') || row.cells[0]?.textContent || '')?.[1];
  }
  function grid(table) {
    const occupiedUntil = [];
    const dates = [];
    const result = [];
    for (const [rowIndex, row] of [...table.rows].entries()) {
      let column = 0;
      const time = rowTime(row);
      for (const cell of row.cells) {
        while ((occupiedUntil[column] || 0) > rowIndex) column++;
        if (cell.tagName === 'TH') dates[column] = dateFrom(cell.textContent);
        if (cell.tagName === 'TD' && cell.colSpan === 1 && dates[column] && time) {
          result.push({ cell, date: dates[column], time, column, rowIndex });
        }
        for (let offset = 0; offset < cell.colSpan; offset++) {
          occupiedUntil[column + offset] = rowIndex + cell.rowSpan;
        }
        column += cell.colSpan;
      }
    }
    return result;
  }
  function parse(table, group, teacher, slots = grid(table)) {
    const result = [];
    for (const { cell, date, time } of slots) {
      if (!cell.matches('td.cell') || cell.dataset.tpuPrepared || cell.querySelector('.encrypt, .tpu-cell')) continue;
      const context = { group, date, time };
      let previous;
      let lastHeading;
      const blocks = chunks(cell).map(nodes => {
        const heading = nodes.find(node => node.nodeType === 1 &&
          (node.matches(subjectSelector) || node.querySelector(subjectSelector)));
        const item = readLesson(nodes, context, previous, teacher);
        const inheritedHeading = item && !heading ? lastHeading : null;
        if (item) { previous = item; if (heading) lastHeading = heading; }
        else { previous = undefined; lastHeading = undefined; }
        return { nodes, lesson: item, inheritedHeading };
      });
      if (blocks.some(block => block.lesson)) result.push({ cell, blocks });
    }
    return result;
  }
  const api = { parse, dateFrom, grid, rowTime, sourceLabel };
  globalThis.TpuFilter.parser = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
