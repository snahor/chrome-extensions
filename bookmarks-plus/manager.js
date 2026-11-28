import { compile, flatten, buildFolders } from './query.js';

const ROW = 40, OVERSCAN = 10;
const $ = id => document.getElementById(id);
const [q, count, viewport, spacer, rows, treeEl, dialog] =
  ['q', 'count', 'viewport', 'spacer', 'rows', 'tree', 'edit'].map($);

let all = [], view = [], byId = new Map(), folders = [];
const selected = new Set();               // selected bookmark ids; always a subset of `view`
let lastIdx = -1;                         // range anchor for shift-click / shift+arrows
let cursor = -1;                          // row the keyboard is on
let folderPaths = new Map();               // folder id -> "Bookmarks bar / python" (same format as b.path)
let sort = { key: 'added', dir: -1 };
const fmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function sortView() {
  const { key, dir } = sort;
  view.sort((a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0) * dir);
}

function applyFilter(keepScroll = false) {
  const pred = compile(q.value);
  view = all.filter(pred);
  const shown = new Set(view.map(b => b.id));   // selection only covers what's currently shown
  for (const id of selected) if (!shown.has(id)) selected.delete(id);
  sortView();
  count.textContent = `${view.length.toLocaleString()} / ${all.length.toLocaleString()}`;
  spacer.style.height = view.length * ROW + 'px';
  if (!keepScroll) { viewport.scrollTop = 0; cursor = lastIdx = -1; }
  cursor = Math.min(cursor, view.length - 1);
  render();
  updateBulk();
  markSelectedFolder();
}

// Only ~visible rows exist in the DOM, so cost is independent of bookmark count.
function render() {
  const first = Math.max(0, Math.floor(viewport.scrollTop / ROW) - OVERSCAN);
  const last = Math.min(view.length, Math.ceil((viewport.scrollTop + viewport.clientHeight) / ROW) + OVERSCAN);
  const frag = document.createDocumentFragment();
  for (let i = first; i < last; i++) {
    const b = view[i];
    const row = document.createElement('div');
    row.className = 'row' + (selected.has(b.id) ? ' sel' : '');
    row.dataset.id = b.id;
    row.draggable = true;
    const a = document.createElement('a');
    a.draggable = false;
    a.href = b.url; a.target = '_blank'; a.rel = 'noopener'; a.title = b.url; a.textContent = b.title || b.url;
    const cell = document.createElement('span');
    cell.className = 'title';
    const ico = new Image(16, 16);
    ico.loading = 'lazy'; ico.alt = ''; ico.draggable = false;
    ico.src = `${chrome.runtime.getURL('/_favicon/')}?pageUrl=${encodeURIComponent(b.url)}&size=16`;
    cell.append(ico, a);
    row.append(cell);
    for (const text of [b.host, b.path, b.added ? fmt.format(b.added) : '']) {
      const s = document.createElement('span');
      s.className = 'dim'; s.textContent = text;
      row.append(s);
    }
    const acts = document.createElement('span');
    acts.className = 'acts';
    acts.innerHTML = '<button data-act="menu" title="More actions">⋮</button>';
    row.append(acts);
    frag.append(row);
  }
  rows.replaceChildren(frag);
  rows.style.transform = `translateY(${first * ROW}px)`;
}

function updateBulk() {
  $('bulk').hidden = !selected.size;
  $('nsel').textContent = `${selected.size.toLocaleString()} selected`;
}

// ---- sidebar ----
function folderNode(f, depth) {
  const item = document.createElement('div');
  item.className = 'item';
  item.dataset.id = f.id;
  item.style.setProperty('--d', depth);
  if (depth) item.draggable = true;          // top-level folders are Chrome's roots and can't move
  item.innerHTML = '<span></span><span class="n"></span>' + (depth ? '<button class="fmenu" title="More actions">⋮</button>' : '');
  item.firstChild.textContent = f.title;
  item.children[1].textContent = f.count;
  if (!f.children.length) { item.classList.add('leaf'); return item; }
  item.classList.add('has-kids');
  const d = document.createElement('details');
  d.open = depth < 1 || openFolders.has(f.id);
  d.dataset.id = f.id;
  const sum = document.createElement('summary');
  sum.append(item);
  const kids = document.createElement('div');
  kids.className = 'kids';
  kids.append(...f.children.map(c => folderNode(c, depth + 1)));
  d.append(sum, kids);
  return d;
}
const openFolders = new Set();
function renderTree() {
  const allItem = document.createElement('div');
  allItem.className = 'item leaf';
  allItem.innerHTML = '<span>All bookmarks</span><span class="n">' + all.length + '</span>';
  treeEl.replaceChildren(allItem, ...folders.map(f => folderNode(f, 0)));
  markSelectedFolder();
}

// The search box is the source of truth: a folder is "selected" when its path is in a folder:"…" token.
const FOLDER_TOKEN = /(^|\s)folder:"([^"]*)"/g;
function selectedFolderId() {
  for (const m of q.value.matchAll(FOLDER_TOKEN)) {
    const want = m[2].toLowerCase();
    for (const [id, p] of folderPaths) if (p.toLowerCase() === want) return id;
  }
  return null;
}
function markSelectedFolder() {
  const id = selectedFolderId();
  treeEl.querySelector('.sel')?.classList.remove('sel');
  treeEl.querySelector(id ? `.item[data-id="${id}"]` : '.item:not([data-id])')?.classList.add('sel');
}
function setFolderFilter(id) {
  const known = new Set([...folderPaths.values()].map(p => p.toLowerCase()));
  let text = q.value.replace(FOLDER_TOKEN, (m, sp, path) => known.has(path.toLowerCase()) ? '' : m).trim();
  if (id) text = `folder:"${folderPaths.get(id)}" ${text}`.trim();
  q.value = text + (text ? ' ' : '');
}
treeEl.addEventListener('toggle', e => {
  const id = e.target.dataset?.id;
  if (id) e.target.open ? openFolders.add(id) : openFolders.delete(id);
}, true);
async function deleteFolder(id) {
  const f = folderPaths.get(id);
  const n = all.filter(b => b.path === f || b.path.startsWith(f + ' / ')).length;
  if (!confirm(`Permanently delete folder "${f}" and its ${n.toLocaleString()} bookmark(s)?`)) return;
  if (selectedFolderId() === id) { setFolderFilter(null); applyFilter(); }
  await chrome.bookmarks.removeTree(id).catch(err => alert(err.message));
}
async function renameFolder(id) {
  const [node] = await chrome.bookmarks.get(id);
  const title = prompt('Rename folder', node.title)?.trim();
  if (!title || title === node.title) return;
  const old = folderPaths.get(id);
  const next = old.slice(0, old.length - node.title.length) + title;
  if (selectedFolderId() === id) q.value = q.value.split(`folder:"${old}"`).join(`folder:"${next}"`);   // keep the filter on this folder
  await chrome.bookmarks.update(id, { title });
}
treeEl.addEventListener('click', e => {
  const fm = e.target.closest('.fmenu');
  if (fm) { e.preventDefault(); openMenu(fm, 'folder', fm.closest('.item').dataset.id); return; }
  const item = e.target.closest('.item');
  if (!item) return;
  e.preventDefault();                       // don't let <summary> toggle on select
  const folderId = item.dataset.id || null;
  setFolderFilter(folderId);
  if (item.parentElement.tagName === 'SUMMARY') {
    const d = item.closest('details');
    const arrowEnd = (+item.style.getPropertyValue('--d') || 0) * 16 + 8 + 12 + 4;   // indent + padding + arrow width + slack, same as the CSS
    d.open = e.clientX - item.getBoundingClientRect().left < arrowEnd ? !d.open : true;   // arrow toggles, label selects + opens
  }
  if (q.value !== (history.state?.q ?? '')) history.pushState({ q: q.value }, '');   // so Back returns to the previous folder
  applyFilter();
});
addEventListener('popstate', e => {
  q.value = e.state?.q ?? '';
  applyFilter();
});

// ---- edit / delete ----
function folderOptions(list, depth = 0, out = []) {
  for (const f of list) { out.push([f.id, '\u00a0\u00a0'.repeat(depth) + f.title]); folderOptions(f.children, depth + 1, out); }
  return out;
}
let editing = null;
function openEdit(b) {
  editing = b;
  const f = dialog.querySelector('form');
  f.title.value = b.title; f.url.value = b.url;
  f.folder.replaceChildren(...folderOptions(folders).map(([id, label]) => new Option(label, id)));
  f.folder.value = b.parentId;
  dialog.showModal();
}
dialog.addEventListener('close', async () => {
  if (dialog.returnValue !== 'save' || !editing) return;
  const f = dialog.querySelector('form'), b = editing;
  await chrome.bookmarks.update(b.id, { title: f.title.value, url: f.url.value });
  if (f.folder.value !== b.parentId) await chrome.bookmarks.move(b.id, { parentId: f.folder.value });
});
rows.addEventListener('click', async e => {
  if (e.target.closest('a')) return;          // links just open
  const row = e.target.closest('.row');
  if (!row) return;
  cursor = view.findIndex(b => b.id === row.dataset.id);
  if (!e.target.dataset?.act) {
    // plain click = select only this row, ctrl/cmd = toggle, shift = range
    const id = row.dataset.id;
    const idx = view.findIndex(b => b.id === id);
    if (e.shiftKey && lastIdx >= 0) {
      const [lo, hi] = [Math.min(lastIdx, idx), Math.max(lastIdx, idx)];
      if (!(e.ctrlKey || e.metaKey)) selected.clear();
      for (let i = lo; i <= hi; i++) selected.add(view[i].id);
    } else if (e.ctrlKey || e.metaKey) {
      selected.has(id) ? selected.delete(id) : selected.add(id);
      lastIdx = idx;
    } else {
      const only = selected.size === 1 && selected.has(id);
      selected.clear();
      if (!only) selected.add(id);
      lastIdx = idx;
    }
    render(); updateBulk();
    return;
  }
  if (e.target.dataset?.act !== 'menu') return;
  openMenu(e.target, 'bookmark', row.dataset.id);
});
let menuKind = null, menuId = null;
const menu = $('menu');
function openMenu(btn, kind, id) {
  menuKind = kind; menuId = id;
  menu.firstElementChild.textContent = kind === 'folder' ? 'Rename' : 'Edit';
  const r = btn.getBoundingClientRect();
  menu.style.top = Math.min(r.bottom, innerHeight - 90) + 'px';
  menu.style.left = Math.max(0, Math.min(r.right - 140, innerWidth - 150)) + 'px';
  menu.hidden = false;
}
menu.addEventListener('click', async e => {
  const act = e.target.dataset?.act;
  menu.hidden = true;
  if (!act) return;
  if (menuKind === 'folder') return act === 'edit' ? renameFolder(menuId) : deleteFolder(menuId);
  const b = byId.get(menuId);
  if (!b) return;
  if (act === 'edit') openEdit(b);
  else if (confirm(`Delete "${b.title || b.url}"?`)) await chrome.bookmarks.remove(b.id);
});
addEventListener('mousedown', e => { if (!menu.hidden && !menu.contains(e.target)) menu.hidden = true; }, true);
viewport.addEventListener('scroll', () => { menu.hidden = true; });
treeEl.addEventListener('scroll', () => { menu.hidden = true; });

function moveCursor(to, extend) {
  if (!view.length) return;
  cursor = Math.max(0, Math.min(view.length - 1, to));
  if (!extend || lastIdx < 0) lastIdx = cursor;
  const [lo, hi] = [Math.min(lastIdx, cursor), Math.max(lastIdx, cursor)];
  selected.clear();
  for (let i = lo; i <= hi; i++) selected.add(view[i].id);
  const top = cursor * ROW;                   // keep the cursor row inside the viewport
  if (top < viewport.scrollTop) viewport.scrollTop = top;
  else if (top + ROW > viewport.scrollTop + viewport.clientHeight) viewport.scrollTop = top + ROW - viewport.clientHeight;
  render(); updateBulk();
}

// Keyboard: arrows/PageUp/PageDown/Home/End move (shift extends), Enter opens, Delete deletes the selection, Ctrl+A selects all shown, Esc clears.
addEventListener('keydown', e => {
  if (dialog.open) return;
  const tag = document.activeElement?.tagName;
  const inSearch = document.activeElement === q;
  const typing = !inSearch && /^(INPUT|SELECT|TEXTAREA)$/.test(tag);
  if (typing) return;
  if ((e.ctrlKey || e.metaKey || e.altKey) && e.key !== 'a') return;
  const page = Math.max(1, Math.floor(viewport.clientHeight / ROW) - 1);
  const from = cursor < 0 ? -1 : cursor;
  switch (e.key) {
    case 'ArrowDown': moveCursor(from + 1, e.shiftKey); break;
    case 'ArrowUp': moveCursor(cursor < 0 ? 0 : cursor - 1, e.shiftKey); break;
    case 'PageDown': moveCursor(from + page, e.shiftKey); break;
    case 'PageUp': moveCursor(cursor < 0 ? 0 : cursor - page, e.shiftKey); break;
    case 'Home': if (inSearch) return; moveCursor(0, e.shiftKey); break;
    case 'End': if (inSearch) return; moveCursor(view.length - 1, e.shiftKey); break;
    case 'Enter':
      if (inSearch || cursor < 0) return;
      open(view[cursor].url, '_blank', 'noopener');
      break;
    case 'a':
      if (!(e.ctrlKey || e.metaKey) || inSearch) return;
      for (const b of view) selected.add(b.id);
      render(); updateBulk();
      break;
    case 'Delete':
      if (inSearch || !selected.size) return;
      deleteSelected();
      break;
    case '/':
      if (inSearch || e.ctrlKey || e.metaKey || e.altKey) return;
      q.focus(); q.select();
      break;
    case 'Escape':
      if (!selected.size) return;
      selected.clear(); render(); updateBulk();
      break;
    default: return;
  }
  e.preventDefault();
});
$('clearsel').addEventListener('click', () => { selected.clear(); render(); updateBulk(); });
async function deleteSelected() {
  const ids = [...selected];
  if (!ids.length || !confirm(`Permanently delete ${ids.length.toLocaleString()} bookmark(s)?`)) return;
  selected.clear();
  for (let i = 0; i < ids.length; i += 100)   // chunked so we don't flood the bookmarks API
    await Promise.all(ids.slice(i, i + 100).map(id => chrome.bookmarks.remove(id).catch(() => {})));
}
$('delsel').addEventListener('click', deleteSelected);

// Debounce filtering so keystrokes are never blocked.
let timer;
q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(applyFilter, 60); });

let ticking = false;
viewport.addEventListener('scroll', () => {
  if (!ticking) { ticking = true; requestAnimationFrame(() => { ticking = false; render(); }); }
});
addEventListener('resize', render);

document.querySelector('.head').addEventListener('click', e => {
  const key = e.target.dataset?.sort;
  if (!key) return;
  sort = { key, dir: sort.key === key ? -sort.dir : key === 'added' ? -1 : 1 };
  document.querySelectorAll('.head button').forEach(b =>
    b.className = b.dataset.sort === key ? (sort.dir > 0 ? 'asc' : 'desc') : '');
  sortView();
  viewport.scrollTop = 0;
  render();
});

async function load() {
  const tree = await chrome.bookmarks.getTree();
  all = flatten(tree);
  byId = new Map(all.map(b => [b.id, b]));
  folders = buildFolders(tree);
  for (const id of selected) if (!byId.has(id)) selected.delete(id);
  folderPaths = new Map();
  const walk = (list, prefix) => list.forEach(f => { const p = prefix ? `${prefix} / ${f.title}` : f.title; folderPaths.set(f.id, p); walk(f.children, p); });
  walk(folders, '');
  renderTree();
  applyFilter(true);
}

// ---- drag & drop: bookmarks or folders onto a sidebar folder ----
let drag = null, hot = null, expandTimer;
function canDrop(targetId) {
  if (!drag) return false;
  if (drag.kind === 'bookmarks') return true;
  const src = folderPaths.get(drag.ids[0]), dst = folderPaths.get(targetId);
  return dst !== src && !dst.startsWith(src + ' / ');   // not onto itself or its own subtree
}
function setHot(item) {
  if (hot === item) return;
  hot?.classList.remove('drop');
  clearTimeout(expandTimer);
  hot = item;
  if (!item) return;
  item.classList.add('drop');
  const d = item.parentElement.tagName === 'SUMMARY' && item.closest('details');
  if (d && !d.open) expandTimer = setTimeout(() => { d.open = true; }, 700);   // hover to expand
}
function markDragging(els) { for (const el of els) el.classList.add('dragging'); }
function endDrag() {
  setHot(null); drag = null;
  document.querySelectorAll('.dragging').forEach(el => el.classList.remove('dragging'));
}
rows.addEventListener('dragstart', e => {
  const row = e.target.closest('.row');
  if (!row) return;
  drag = { kind: 'bookmarks', ids: selected.has(row.dataset.id) ? [...selected] : [row.dataset.id] };
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', `${drag.ids.length} bookmark(s)`);
  markDragging(drag.ids.length > 1 ? rows.querySelectorAll('.row.sel') : [row]);   // set before the drag image is captured
});
treeEl.addEventListener('dragstart', e => {
  const item = e.target.closest?.('.item[draggable=true]');
  if (!item) return;
  drag = { kind: 'folder', ids: [item.dataset.id] };
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', folderPaths.get(item.dataset.id));
  markDragging([item]);
});
treeEl.addEventListener('dragover', e => {
  const item = e.target.closest('.item[data-id]');
  if (!item || !canDrop(item.dataset.id)) { setHot(null); return; }
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  setHot(item);
});
treeEl.addEventListener('drop', async e => {
  const item = e.target.closest('.item[data-id]');
  if (!item || !canDrop(item.dataset.id)) return;
  e.preventDefault();
  const { ids } = drag, parentId = item.dataset.id;
  endDrag();
  for (let i = 0; i < ids.length; i += 100)
    await Promise.all(ids.slice(i, i + 100).map(id => chrome.bookmarks.move(id, { parentId }).catch(() => {})));
});
addEventListener('dragend', endDrag);

// Reload (coalesced) when bookmarks change, including from our own edits.
let reload;
for (const ev of ['onCreated', 'onRemoved', 'onChanged', 'onMoved', 'onImportEnded'])
  chrome.bookmarks[ev].addListener(() => { clearTimeout(reload); reload = setTimeout(load, 150); });

document.querySelector('.head [data-sort=added]').className = 'desc';
load();
