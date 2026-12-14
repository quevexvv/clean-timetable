(() => {
  const origins = new Set(['https://my-rasp.tpu.ru', 'https://ro-rasp.tpu.ru']);
  function timetable(url) {
    if (!origins.has(url.origin) || url.username || url.password) return;
    const match = /^\/(gruppa|user|sooruzhenie|pomeschenie)_(\d+)\/(\d+\/\d+\/)?view\.html$/.exec(url.pathname);
    if (match) return { kind: match[1], id: match[2], week: match[3] || '' };
  }
  function groupId(url) {
    const page = timetable(url);
    if (page?.kind === 'gruppa') return page.id;
  }
  function teacherPageId(url) {
    const page = timetable(url);
    if (page?.kind === 'user') return page.id;
  }
  function teacherId(href, base) {
    try {
      return teacherPageId(new URL(href, base));
    } catch { /* Ignore malformed links. */ }
  }
  function lessonLink(href, base) {
    if (!href) return;
    let url;
    try { url = new URL(href, base); } catch { return; }
    const page = timetable(url);
    if (!page || page.kind === 'gruppa') return;
    const link = new URL(url.pathname, url.origin);
    for (const [key, value] of url.searchParams) {
      if ((key === 'date' && /^\d{2}\.\d{2}\.\d{4}$/.test(value)) ||
          (key === 'is_archive' && /^[01]$/.test(value))) link.searchParams.set(key, value);
    }
    return link.href;
  }
  function weekUrl(sourceId, current) {
    const page = timetable(current);
    if (page?.kind !== 'gruppa' || !/^(?:gruppa|user)_\d+$/.test(sourceId)) throw new Error('unknownGroup');
    return new URL('/' + sourceId + '/' + page.week + 'view.html', current.origin);
  }
  function groupChoice(row) {
    if (!row || typeof row.text !== 'string' || !row.text.trim() || row.text.length > 200 ||
        typeof row.url !== 'string' || !/^\/redirect\/kalendar\.html\?hash=[\w-]+$/.test(row.url)) return;
    // The search also returns rooms and staff. Only group plans are eligible.
    const label = String(row.html || '').replace(/<[^>]*>|&nbsp;/gi, ' ');
    if (/[-–—]\s*План\s*\)?\s*$/iu.test(label)) return { label: row.text.trim(), path: row.url };
  }
  (globalThis.TpuFilter ||= {}).site = { groupId, teacherId, teacherPageId, lessonLink, weekUrl, groupChoice };
})();
