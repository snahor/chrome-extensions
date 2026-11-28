// Query parsing and matching. No DOM / chrome.* access, so it can be tested in node.
// Syntax (like devtools): `key:value`, `-key:value` to negate, "quoted values", bare words match title+url.
// Keys: domain, url, title, folder, before, after, on (dates: YYYY, YYYY-MM or YYYY-MM-DD)

const KEYS = new Set(['domain', 'url', 'title', 'folder', 'before', 'after', 'on']);

export function tokenize(input) {
  const out = [];
  const re = /(-?)(?:(\w+):)?(?:"([^"]*)"|(\S+))/g;
  let m;
  while ((m = re.exec(input))) {
    let [, neg, key, quoted, bare] = m;
    let value = quoted ?? bare;
    key = key?.toLowerCase();
    if (key && !KEYS.has(key)) { // not a filter: treat "foo:bar" as plain text
      value = `${key}:${value}`;
      key = undefined;
    }
    out.push({ neg: !!neg, key: key || 'text', value: value.toLowerCase() });
  }
  return out;
}

// "2024", "2024-05", "2024-05-17" -> [startMs, endMs) in local time, or null if invalid
export function dateRange(s) {
  const m = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(s);
  if (!m) return null;
  const [y, mo, d] = [+m[1], m[2] ? +m[2] - 1 : 0, m[3] ? +m[3] : 1];
  const start = new Date(y, mo, d);
  const end = m[3] ? new Date(y, mo, d + 1) : m[2] ? new Date(y, mo + 1, 1) : new Date(y + 1, 0, 1);
  return [start.getTime(), end.getTime()];
}

function hostMatches(host, want) {
  want = want.replace(/^\*?\.?/, '');
  return host === want || host.endsWith('.' + want);
}

export function compile(input) {
  const preds = tokenize(input).map(({ neg, key, value }) => {
    let test;
    switch (key) {
      case 'domain': test = b => hostMatches(b.host, value); break;
      case 'url': test = b => b.lurl.includes(value); break;
      case 'title': test = b => b.ltitle.includes(value); break;
      // full paths ("a / b") match whole segments from the sidebar; plain words match as a substring
      case 'folder': test = value.includes(' / ')
        ? b => (b.lpath + ' / ').startsWith(value + ' / ') || (' / ' + b.lpath + ' / ').includes(' / ' + value + ' / ')
        : b => b.lpath.includes(value); break;
      case 'before': { const r = dateRange(value); test = r ? b => b.added < r[0] : () => true; break; }
      case 'after': { const r = dateRange(value); test = r ? b => b.added >= r[1] : () => true; break; }
      case 'on': { const r = dateRange(value); test = r ? b => b.added >= r[0] && b.added < r[1] : () => true; break; }
      default: test = b => b.ltitle.includes(value) || b.lurl.includes(value);
    }
    return neg ? b => !test(b) : test;
  });
  return b => { for (const p of preds) if (!p(b)) return false; return true; };
}


// Flatten the bookmark tree into plain records with precomputed lowercase fields.
export function flatten(nodes, path = [], out = [], anc = []) {
  for (const n of nodes) {
    if (n.url) {
      let host = '';
      try { host = new URL(n.url).hostname.toLowerCase(); } catch {}
      const p = path.join(' / ');
      out.push({
        id: n.id, title: n.title, url: n.url, host, path: p, parentId: n.parentId, anc,
        added: n.dateAdded ?? 0,
        ltitle: n.title.toLowerCase(), lurl: n.url.toLowerCase(), lpath: p.toLowerCase(),
      });
    } else if (n.children) {
      flatten(n.children, n.title ? [...path, n.title] : path, out, [...anc, n.id]);
    }
  }
  return out;
}

// Folder tree with recursive bookmark counts. Skips the invisible root node.
export function buildFolders(nodes) {
  const walk = n => {
    const kids = (n.children || []).filter(c => !c.url).map(walk);
    const direct = (n.children || []).filter(c => c.url).length;
    return { id: n.id, title: n.title, children: kids, count: direct + kids.reduce((a, k) => a + k.count, 0) };
  };
  return nodes.flatMap(r => walk(r).children);
}
