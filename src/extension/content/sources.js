(() => {
  const { site, parser, rules } = globalThis.TpuFilter;
  async function search(query, signal) {
    const url = new URL('/select/search/main.html', location.origin);
    url.searchParams.set('q', query);
    const response = await fetch(url.href, { signal, mode: 'same-origin', redirect: 'error' });
    if (!response.ok) throw new Error('searchFailed');
    const { result } = await response.json();
    return result.filter(row => typeof row.text === 'string' && row.text.length <= 200 &&
      /\d/.test(row.text) && / - План</.test(row.html) &&
      /^\/redirect\/kalendar\.html\?hash=[\w-]+$/.test(row.url))
      .map(row => ({ label: row.text, path: row.url }));
  }
  async function resolveTarget(choice, signal) {
    if (choice.group) return choice;
    // Search IDs identify calendars, not the group in the final timetable URL.
    const response = await fetch(new URL(choice.path, location.origin).href, { signal, mode: 'same-origin' });
    const url = new URL(response.url);
    const group = site.groupId(url);
    if (!response.ok || url.origin !== location.origin || !group) throw new Error('unknownGroup');
    return { label: choice.label, group };
  }
  function weekUrl(source) {
    const week = /^\/gruppa_\d+\/(\d+\/\d+\/)?view\.html$/.exec(location.pathname)?.[1] || '';
    return new URL('/' + rules.sourceId(source) + '/' + week + 'view.html', location.origin);
  }
  // Rebuild only the site's text, formatting and verified timetable links.
  function copy(node) {
    if (node.nodeType === 3) return document.createTextNode(node.textContent);
    if (node.nodeType !== 1 || !['DIV', 'SPAN', 'B', 'A', 'BR'].includes(node.tagName) ||
        node.matches('.btn, .btn-group')) return null;
    const element = document.createElement(node.localName);
    if (node.title) element.title = node.title;
    if (node.tagName === 'A') {
      const path = node.getAttribute('href') || '';
      if (/^\/(?:user|sooruzhenie|pomeschenie)_\d+\/(?:\d+\/\d+\/)?view\.html(?:\?date=[\d.]+)?$/.test(path)) {
        element.href = location.origin + path;
        element.className = 'green';
      }
    }
    element.append(...[...node.childNodes].map(copy).filter(Boolean));
    return element;
  }
  function read(table, source, url) {
    const teacher = source.teacherPage ? { id: source.group, label: source.sourceLabel } : undefined;
    const items = [];
    for (const { cell, blocks } of parser.parse(table, source.group, teacher)) {
      for (const { lesson, nodes, inheritedHeading } of blocks) {
        if (!lesson) continue;
        const content = document.createDocumentFragment();
        if (inheritedHeading) content.append(copy(inheritedHeading));
        content.append(...nodes.map(copy).filter(Boolean));
        if (teacher) {
          const link = document.createElement('a');
          link.className = 'green';
          link.href = url.href;
          const heading = content.querySelector('b[title="Консультация"]')?.previousSibling;
          const named = heading?.nodeType === 3 && /^(\s*Консультация\s+пр\.\s+)(.+?)(\s*\(\s*)$/u.exec(heading.data);
          if (named) {
            link.textContent = named[2];
            link.title = teacher.label;
            heading.replaceWith(named[1], link, named[3]);
          } else {
            link.textContent = teacher.label;
            content.append(link);
          }
        }
        items.push({ lesson: { ...lesson, teacherPage: !!teacher }, content, color: cell.style.backgroundColor });
      }
    }
    return items;
  }
  function loadWeek(source, dates, signal) {
    // Let TPU render its own encrypted subjects. Content scripts only run in the top frame.
    const url = weekUrl(source);
    return new Promise((resolve, reject) => {
      const frame = document.createElement('iframe');
      frame.hidden = true;
      frame.referrerPolicy = 'no-referrer';
      // The window load event can wait for unrelated third-party resources.
      const polling = setInterval(inspect, 150);
      const timer = setTimeout(fail, 15000);
      function cleanup() {
        clearTimeout(timer);
        clearInterval(polling);
        signal.removeEventListener('abort', fail);
        frame.remove();
      }
      function fail() {
        cleanup();
        reject(new Error('sourceFailed'));
      }
      signal.addEventListener('abort', fail, { once: true });
      function inspect() {
        try {
          const doc = frame.contentDocument;
          if (!doc || doc.URL === 'about:blank' || doc.readyState === 'loading') return;
          if (doc.location.origin !== url.origin || doc.location.pathname !== url.pathname) return fail();
          const table = doc.querySelector('table.timetable');
          if (!table || table.querySelector('.encrypt')) return;
          if (!parser.grid(table).some(cell => dates.has(cell.date))) return fail();
          const items = read(table, source, url);
          cleanup();
          resolve(items);
        } catch { fail(); }
      }
      frame.src = url.href;
      document.body.append(frame);
    });
  }
  globalThis.TpuFilter.sources = { search, resolveTarget, loadWeek, read };
})();
