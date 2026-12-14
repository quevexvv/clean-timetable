(() => {
  const normalize = value => String(value).normalize('NFKC').replace(/\s+/gu, ' ').trim();
  const consultationType = 'КС';
  function isTeacherConsultation(item, teacher) {
    return item?.type === consultationType && Array.isArray(item.teacherIds) &&
      item.teacherIds.length === 1 && item.teacherIds[0] === teacher;
  }
  const emptyState = () => ({ version: 1, rules: [], skipped: [], allowed: [] });
  class RuleError extends Error {}
  function errorMessage(error, translate) {
    return error instanceof RuleError ? translate(error.message) : error.message;
  }
  function lesson(value) {
    if (!value || !/^\d+$/.test(value.group) || typeof value.subject !== 'string' ||
        !normalize(value.subject) || value.subject.length > 2000 ||
        typeof value.type !== 'string' || !normalize(value.type) || value.type.length > 100 ||
        !Array.isArray(value.teacherIds) || value.teacherIds.some(id => !/^\d+$/.test(id))) {
      throw new RuleError('invalidLesson');
    }
    return {
      group: value.group, subject: normalize(value.subject), type: normalize(value.type),
      teacherIds: [...new Set(value.teacherIds)].sort(),
      teacherLabel: normalize(value.teacherLabel || '').slice(0, 1000),
      date: value.date, time: value.time,
    };
  }
  function classFields(item) {
    return [item.subject.toLocaleLowerCase('ru'), item.teacherIds, item.type];
  }
  function ruleKey(value) {
    const item = lesson(value);
    return JSON.stringify([item.group, ...classFields(item)]);
  }
  function occurrenceKey(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value.date) || !/^\d{2}:\d{2}$/.test(value.time)) {
      throw new RuleError('missingDateTime');
    }
    return JSON.stringify([ruleKey(value), value.date, value.time]);
  }
  function sourceId(item) {
    return `${item.teacherPage ? 'user' : 'gruppa'}_${item.group}`;
  }
  function matches(entry, item) {
    return sourceId(entry) === sourceId(item) && ruleKey(entry) === ruleKey(item) &&
      (!entry.date || occurrenceKey(entry) === occurrenceKey(item));
  }
  function checkAddition(entry) {
    ruleKey(entry);
    if (entry.date !== undefined || entry.time !== undefined) occurrenceKey(entry);
    if (typeof entry.group !== 'string' || typeof entry.teacherPage !== 'boolean' ||
        (entry.teacherPage && !isTeacherConsultation(entry, entry.group)) ||
        typeof entry.sourceLabel !== 'string' || !entry.sourceLabel || entry.sourceLabel.length > 200 ||
        !Array.isArray(entry.skipped) || entry.skipped.some(key =>
          typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(key))) {
      throw new RuleError('unsupportedRules');
    }
  }
  const slot = item => `${item.date}T${item.time}`;
  function selectAdditions(entries, weeks, native) {
    // A shared lecture can be listed under several groups in the same slot.
    const identity = item => JSON.stringify([...classFields(lesson(item)), item.date, item.time]);
    const seen = new Set(native.map(identity));
    const selected = new Map();
    for (const entry of entries) {
      for (const item of weeks.get(sourceId(entry)) || []) {
        if (!matches(entry, item.lesson)) continue;
        const key = identity(item.lesson);
        if (seen.has(key)) continue;
        const skipped = entry.skipped.includes(slot(item.lesson));
        // A skip belongs to its source. Prefer a still-active copy of a shared class.
        if (!selected.has(key) || (selected.get(key).skipped && !skipped)) {
          selected.set(key, { entry, item, skipped });
        }
      }
    }
    return [...selected.values()];
  }
  function changeAddition(state, action, value) {
    const next = structuredClone(validateState(state));
    const entries = next.additions ||= [];
    const item = { ...lesson(value), teacherPage: value.teacherPage === true,
      sourceLabel: normalize(value.sourceLabel || ''), skipped: [] };
    if (action === 'subscribe' || action === 'add') {
      occurrenceKey(item);
      checkAddition(item);
      const current = entries.find(entry => matches(entry, item));
      if (current && !current.date) {
        current.skipped = current.skipped.filter(key => key !== slot(item));
      } else if (action === 'subscribe') {
        delete item.date;
        delete item.time;
        next.additions = entries.filter(entry => !matches(item, entry));
        next.additions.push(item);
      } else if (!current) entries.push(item);
    } else if (action === 'remove') {
      next.additions = entries.filter(entry => !(Boolean(entry.date) === Boolean(item.date) && matches(entry, item)));
    } else if (action === 'skip' || action === 'restore') {
      occurrenceKey(item);
      const entry = entries.find(candidate => !candidate.date && matches(candidate, item));
      if (!entry) throw new RuleError('invalidLesson');
      entry.skipped = entry.skipped.filter(key => key !== slot(item));
      if (action === 'skip') entry.skipped.push(slot(item));
    } else throw new RuleError('unknownAction');
    return next;
  }
  function validateState(value) {
    if (!value || value.version !== 1 || !Array.isArray(value.rules) ||
        !Array.isArray(value.skipped) || !Array.isArray(value.allowed) ||
        [...value.skipped, ...value.allowed].some(key => typeof key !== 'string')) {
      throw new RuleError('unsupportedRules');
    }
    value.rules.forEach(ruleKey);
    if (value.additions !== undefined) {
      if (!Array.isArray(value.additions)) throw new RuleError('unsupportedRules');
      value.additions.forEach(checkAddition);
    }
    for (const entry of [...value.skipped, ...value.allowed]) {
      let valid = false;
      try {
        const [key, date, time] = JSON.parse(entry);
        const [group, subject, teacherIds, type] = JSON.parse(key);
        valid = occurrenceKey({ group, subject, teacherIds, type, date, time }) === entry;
      } catch { /* Malformed saved exceptions must not be overwritten. */ }
      if (!valid) throw new RuleError('invalidExceptions');
    }
    return value;
  }
  function reason(state, item) {
    const occurrence = occurrenceKey(item);
    if (state.allowed.includes(occurrence)) return '';
    if (state.skipped.includes(occurrence)) return 'skippedLesson';
    if (state.rules.some(rule => ruleKey(rule) === ruleKey(item))) return 'hiddenByRule';
    return '';
  }
  function change(state, action, value) {
    validateState(state);
    const item = lesson(value);
    const key = ruleKey(item);
    const next = structuredClone(state);
    if (action === 'hide') {
      if (!next.rules.some(rule => ruleKey(rule) === key)) {
        const { date, time, ...rule } = item;
        next.rules.push(rule);
      }
      // A new permanent hide also hides previously restored occurrences of this rule.
      next.allowed = next.allowed.filter(entry => JSON.parse(entry)[0] !== key);
    } else if (action === 'unhide') {
      next.rules = next.rules.filter(rule => ruleKey(rule) !== key);
      next.allowed = next.allowed.filter(entry => JSON.parse(entry)[0] !== key);
    } else if (action === 'skip' || action === 'restore') {
      const occurrence = occurrenceKey(item);
      next.skipped = next.skipped.filter(entry => entry !== occurrence);
      next.allowed = next.allowed.filter(entry => entry !== occurrence);
      if (action === 'skip') next.skipped.push(occurrence);
      else if (next.rules.some(rule => ruleKey(rule) === key)) next.allowed.push(occurrence);
    } else throw new RuleError('unknownAction');
    return next;
  }
  const api = { RuleError, errorMessage, normalize, lesson, emptyState, validateState, ruleKey, occurrenceKey, reason, change,
    sourceId, matches, slot, changeAddition, selectAdditions, consultationType, isTeacherConsultation };
  (globalThis.TpuFilter ||= {}).rules = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
