import '@fontsource-variable/hanken-grotesk'
import '@fontsource/mukta/devanagari-400.css'
import '@fontsource/mukta/devanagari-600.css'
import '@fontsource/mukta/devanagari-700.css'
import './style.css'
import { store, isDesktop } from './storage.js'
import { createEditor, imageUrl, HIGHLIGHTS, INKS } from './editor.js'
import * as T from './text.js'
import { startUpdates, checkNow, version } from './update.js'

const $ = id => document.getElementById(id)
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }
const MOD = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl+'
const NEW_KEY = isDesktop ? MOD + 'N' : 'Alt+N'

const settings = Object.assign({ theme: 'system', size: 17, width: 760, side: true, closed: [], last: '', project: null }, JSON.parse(localStorage.getItem('tipan.settings') || '{}'))
if (settings.look !== 2) Object.assign(settings, { look: 2, size: 17, width: 760 })
const keep = () => localStorage.setItem('tipan.settings', JSON.stringify(settings))
const narrow = matchMedia('(max-width: 760px)')

const notes = new Map()
let folders = [], meta = { pinned: [], trash: {} }
let cur = null, front = '', dirty = false, timer, busy = Promise.resolve(), settled = '', seenTitle = '', view = 'notes'

/* ---------- small UI pieces ---------- */
let toastTimer
function toast(text, action, run) {
  const t = $('toast'); t.replaceChildren(el('span', '', text))
  if (action) { const b = el('button', '', action); b.onclick = () => { t.classList.remove('on'); run() }; t.append(b) }
  t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), action ? 7000 : 3200)
}
const fail = (text, e) => { console.error(text, e); toast(text) }

function openMenu(items, anchor) {
  const m = $('menu'); m.replaceChildren()
  for (const it of items) {
    if (!it) { m.append(el('hr')); continue }
    const b = el('button', it.danger ? 'danger' : '', it.label); b.setAttribute('role', 'menuitem')
    if (it.on) b.classList.add('on')
    if (it.key) b.append(el('kbd', '', it.key))
    b.onclick = () => { closeMenu(); it.run() }
    m.append(b)
  }
  m.hidden = false
  const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y }
  const w = m.offsetWidth, h = m.offsetHeight
  m.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px'
  m.style.top = (r.bottom + h + 8 > innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6) + 'px'
  m.querySelector('button')?.focus()
}
const closeMenu = () => { $('menu').hidden = true }
addEventListener('pointerdown', e => { if (!$('menu').contains(e.target)) closeMenu(); if (!$('suggest').contains(e.target)) closeSuggest() })
$('menu').addEventListener('keydown', e => {
  const b = [...$('menu').querySelectorAll('button')], i = b.indexOf(document.activeElement)
  if (e.key === 'ArrowDown') b[(i + 1) % b.length].focus()
  else if (e.key === 'ArrowUp') b[(i - 1 + b.length) % b.length].focus()
  else if (e.key === 'Escape') { closeMenu(); ed.editor.commands.focus() } else return
  e.preventDefault(); e.stopPropagation()
})

function sheet(build) {
  const d = $('sheet'); d.replaceChildren(); build(d, () => d.close()); d.showModal()
}
$('sheet').addEventListener('click', e => { if (e.target === $('sheet')) $('sheet').close() })
const askText = (title, value, action) => new Promise(done => {
  sheet((d, close) => {
    const f = el('form'), i = el('input'), row = el('div', 'row'), no = el('button', '', 'Cancel'), ok = el('button', 'main', action)
    i.value = value; i.setAttribute('aria-label', title); no.type = 'button'; no.onclick = close; row.append(no, ok)
    f.append(el('h2', '', title), i, row); f.onsubmit = e => { e.preventDefault(); const v = i.value.trim(); d.onclose = null; close(); done(v) }
    d.onclose = () => done(''); d.append(f); setTimeout(() => i.select())
  })
})
const confirmBox = (title, text, action) => new Promise(done => {
  sheet((d, close) => {
    const row = el('div', 'row'), no = el('button', '', 'Cancel'), ok = el('button', 'main danger', action)
    no.onclick = close; ok.onclick = () => { d.onclose = null; close(); done(true) }; row.append(no, ok)
    d.onclose = () => done(false); d.append(el('h2', '', title), el('p', '', text), row)
  })
})

/* ---------- notes ---------- */
const inTrash = p => p.startsWith('.trash/')
function put(path, text, mtime) {
  const n = { path, text, mtime, title: T.titleOf(path, text), folder: T.folderOf(path), tags: T.tagsOf(text) }
  notes.set(path, n); return n
}
const live = () => [...notes.values()].filter(n => !inTrash(n.path)).sort((a, b) => b.mtime - a.mtime)
const byTitle = t => live().find(n => n.title.toLowerCase() === t.trim().toLowerCase())
const saveMeta = () => store.writeMeta(meta).catch(e => fail('Pins could not be saved.', e))
const lock = fn => busy = busy.then(fn, fn)

async function reload() {
  const r = await store.list()
  notes.clear(); folders = r.folders
  for (const n of r.notes) put(n.path, n.text, n.mtime)
}

const ed = createEditor($('editor'), {
  change() { dirty = true; clearTimeout(timer); timer = setTimeout(save, 500); $('main').classList.add('typing'); suggest(); count(); outlineSoon() },
  select() { bubble(); suggest(); if (ed?.editor.state.selection.$from.index(0) > 0) settle() },
  blur() { setTimeout(() => { if (!$('bubble').contains(document.activeElement)) $('bubble').hidden = true }, 80) },
  keydown: suggestKey, openLink, openTag: t => palette('#' + t), error: fail
})
addEventListener('mousemove', () => $('main').classList.remove('typing'))

function save() {
  clearTimeout(timer)
  return lock(async () => {
    if (!dirty || !cur) return
    const note = cur, body = ed.markdown(), text = front + body
    dirty = false
    if (note.draft && !T.plain(body.replace(/^#+/, ''))) return
    try {
      if (note.draft) note.path = T.uniquePath(note.folder, T.headingOf(text) || 'Untitled', notes.keys())
      let mtime
      try { mtime = await store.write(note.path, text, note.draft ? null : note.mtime) } catch (e) {
        if (e !== 'conflict') throw e
        // Something else changed this file since we read it. Keep both versions.
        const other = (await store.read(note.path)).replace(/^(# .*?)[ \t]*$/m, '$1 (other version)')
        const copy = T.uniquePath(note.folder, note.title + ' (other version)', notes.keys())
        put(copy, other, await store.write(copy, other))
        mtime = await store.write(note.path, text)
        toast('This page was also changed outside Tipan. The other version is saved next to it.')
      }
      const fresh = put(note.path, text, mtime)
      if (cur === note) { cur = fresh; settings.last = fresh.path; keep() }
      $('unsaved').hidden = true
      list(); head()
    } catch (e) { dirty = true; $('unsaved').hidden = false; fail('Not saved. Your text is still here; trying again shortly.', e); timer = setTimeout(save, 4000) }
  })
}

// Once the title is finished, name the file after it and repoint [[links]] to it.
async function settle() {
  if (!cur || cur.draft || inTrash(cur.path)) return
  const first = ed.editor.state.doc.firstChild?.textContent
  if (first === seenTitle) return
  seenTitle = first
  await save()
  const n0 = cur, old = settled
  return lock(async () => {
    const n = notes.get(n0.path), title = n && T.headingOf(n.text)
    if (!title || title === old) return
    const wasOpen = cur?.path === n.path
    if (![n.path, n.path.replace(/ \d+\.md$/i, '.md')].includes((n.folder ? n.folder + '/' : '') + T.fileName(title) + '.md')) {
      const to = T.uniquePath(n.folder, title, [...notes.keys()].filter(p => p !== n.path))
      await relocate(n.path, to)
    }
    if (old && !byTitle(old)) for (const o of live()) {
      if (o.path === cur?.path || !T.linksOf(o.text).has(old.toLowerCase())) continue
      const text = T.renameLinks(o.text, old, title); put(o.path, text, await store.write(o.path, text))
    }
    if (wasOpen) settled = title
    list(); head()
  }).catch(e => fail('The file could not be renamed. Your text is saved.', e))
}
async function relocate(from, to) {
  if (from === to) return
  await store.move(from, to)
  const n = notes.get(from); notes.delete(from); const m = put(to, n.text, n.mtime)
  if (cur?.path === from) { cur = m; settings.last = to; keep() }
  for (const s of [...behind, ...ahead]) if (s.path === from) s.path = to
  const i = meta.pinned.indexOf(from); if (i >= 0) { meta.pinned[i] = to; await saveMeta() }
  return m
}
const leave = async () => { await save(); await settle() }

const DAILY = 'Daily'
async function open(path, focus = true) {
  await leave()
  const n = notes.get(path); if (!n) return
  if (!inTrash(path)) { view = 'notes'; reveal(n.folder) }
  show(n); if (focus && !narrow.matches) ed.editor.commands.focus(n.text.length < 400 ? 'end' : 'start')
  if (narrow.matches) showSide(false)
}
// Pages visited, for Alt+Left and Alt+Right. Each remembers how far down it was scrolled.
let behind = [], ahead = [], travelling = false
const spot = () => cur && cur.path && !cur.draft && { path: cur.path, y: $('scroll').scrollTop }
async function travel(from, to) {
  await leave()
  let next; do next = from.pop(); while (next && (!notes.has(next.path) || inTrash(next.path) || next.path === cur?.path))
  if (!next) return
  const now = spot(), n = notes.get(next.path); if (now) to.push(now)
  view = 'notes'; reveal(n.folder); travelling = true; show(n); travelling = false
  ed.editor.view.dom.focus({ preventScroll: true })
  // Pictures load after the text, so aim again once they have taken up their space.
  const aim = () => { if (cur?.path === next.path) $('scroll').scrollTop = next.y }
  aim(); Promise.all([...$('editor').querySelectorAll('img')].map(i => i.complete && i.src ? 0 : new Promise(r => { i.onload = i.onerror = r; setTimeout(r, 1500) }))).then(aim)
}
const goBack = () => travel(behind, ahead), goForward = () => travel(ahead, behind)
function show(n) {
  const was = spot(); if (!travelling && was && was.path !== n.path) { behind.push(was); behind = behind.slice(-50); ahead.length = 0 }
  if (settings.project === null) settings.project = T.levels(n.folder)[0]
  cur = n; dirty = false; $('unsaved').hidden = true
  const [f, body] = T.splitFront(n.text); front = f
  if (pen) drop()
  ed.load(body, n.draft && !n.title); ed.editor.setEditable(!inTrash(n.path), false)
  settled = n.draft ? '' : T.headingOf(n.text); seenTitle = n.draft ? null : ed.editor.state.doc.firstChild?.textContent
  settings.last = n.draft ? '' : n.path; keep()
  $('scroll').scrollTop = 0; closeSuggest(); $('bubble').hidden = true
  list(); head(); count(); outline()
}
const here = () => cur && !inTrash(cur.path) && T.levels(cur.folder)[0] === settings.project ? cur.folder : settings.project || ''
async function create(title = '', folder = here(), body = '') {
  await leave()
  view = 'notes'; reveal(folder)
  const n = { path: '', text: `# ${title}\n\n${body}`, title, folder, tags: [], draft: true }
  show(n); if (title) { dirty = true; await save() }
  ed.editor.commands.focus(title ? 'end' : 'start')
  if (narrow.matches) showSide(false)
}
async function openLink(title) { const n = byTitle(title); n ? open(n.path) : create(title) }
function today() {
  const d = new Date(), t = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const n = byTitle(t); n ? open(n.path) : create(t, DAILY)
}
async function bin(n) {
  const to = T.uniquePath('.trash', n.title, notes.keys())
  meta.trash[to] = n.path; meta.pinned = meta.pinned.filter(p => p !== n.path)
  await relocate(n.path, to); return to
}
async function trashNote(n) {
  if (n.draft) return show1()
  await leave(); n = notes.get(n.path) || cur
  await lock(async () => {
    const was = cur?.path === n.path, to = await bin(n)
    await saveMeta()
    if (was) cur = null
    toast('Moved to trash', 'Undo', () => restore(to))
  }).catch(e => fail('The page could not be moved to trash.', e))
  if (!cur) show1(); list()
}
async function restore(p) {
  const n = notes.get(p); if (!n) return
  const from = meta.trash[p] || ''; delete meta.trash[p]
  const to = T.uniquePath(T.folderOf(from), from ? from.split('/').pop().replace(/\.md$/i, '') : n.title, notes.keys())
  try { await relocate(p, to); await saveMeta(); view = 'notes'; show(notes.get(to)) } catch (e) { fail('The page could not be restored.', e) }
}
const show1 = () => { const p = settings.project, n = live().find(n => p ? n.path.startsWith(p + '/') : !n.folder) || (p ? null : live()[0]); cur = null; n ? show(n) : create() }
async function moveTo(n, folder) {
  await leave(); n = notes.get(n.path) || cur
  try {
    if (folder && !folders.includes(folder)) { await store.addFolder(folder); folders.push(folder) }
    await relocate(n.path, T.uniquePath(folder, n.path.split('/').pop().replace(/\.md$/i, ''), notes.keys())); list(); head()
  } catch (e) { fail('The page could not be moved.', e) }
}
const projects = () => allFolders().filter(f => !f.includes('/'))
async function goProject(p) {
  await leave(); settings.project = p; view = 'notes'; keep()
  const n = live().find(n => p ? n.path.startsWith(p + '/') : !n.folder)
  n ? show(n) : create('', p)
}
const addFolder = async f => { await store.addFolder(f); if (!folders.includes(f)) folders.push(f); reveal(f); list() }
async function newProject(n) {
  const raw = await askText('New project', '', 'Create project'); if (!raw) return
  const f = T.folderName(raw)
  if (n) return moveTo(n, f)
  try { await addFolder(f); settings.project = f; keep(); create('', f) } catch (e) { fail('The project could not be created.', e) }
}
async function newSubject(project) {
  const raw = await askText(`New subject in ${project}`, '', 'Create subject'); if (!raw) return
  const f = project + '/' + T.folderName(raw)
  try { await addFolder(f); create('', f) } catch (e) { fail('The subject could not be created.', e) }
}
const under = f => [...notes.values()].filter(n => n.path.startsWith(f + '/'))
async function renameFolder(f) {
  const cut = f.lastIndexOf('/') + 1, kind = cut ? 'subject' : 'project'
  const raw = await askText(`Rename ${kind}`, f.slice(cut), 'Rename'); if (!raw) return
  const to = f.slice(0, cut) + T.folderName(raw); if (to === f) return
  if (to.toLowerCase() !== f.toLowerCase() && allFolders().some(x => x.toLowerCase() === to.toLowerCase())) return toast(`There is already a ${kind} called ${to.slice(cut)}.`)
  await leave()
  const swap = p => p === f ? to : p.startsWith(f + '/') ? to + p.slice(f.length) : p
  await lock(async () => {
    await store.renameFolder(f, to)
    for (const n of under(f)) { const open = cur?.path === n.path; notes.delete(n.path); const m = put(swap(n.path), n.text, n.mtime); if (open) { cur = m; settings.last = m.path } }
    if (cur?.draft) cur.folder = swap(cur.folder)
    folders = [...new Set(folders.map(swap))]; settings.closed = settings.closed.map(swap); settings.project = swap(settings.project); keep()
    meta.pinned = meta.pinned.map(swap); for (const s of [...behind, ...ahead]) s.path = swap(s.path); for (const k in meta.trash) meta.trash[k] = swap(meta.trash[k])
    await saveMeta()
  }).catch(e => fail(`The ${kind} could not be renamed. A file in it may be open in another program.`, e))
  list(); head()
}
async function removeFolder(f) {
  await leave()
  const kind = f.includes('/') ? 'subject' : 'project', pages = under(f), n = pages.length
  if (n && !await confirmBox(`Delete ${f.split('/').pop()}?`, `${n} ${n === 1 ? 'page moves' : 'pages move'} to the trash. You can restore ${n === 1 ? 'it' : 'them'} from there.`, `Delete ${kind}`)) return
  await lock(async () => {
    const was = cur && (cur.path.startsWith(f + '/') || cur.draft && (cur.folder + '/').startsWith(f + '/'))
    for (const p of pages) await bin(p)
    await saveMeta()
    if (was) cur = null
    for (const x of allFolders().filter(x => x === f || x.startsWith(f + '/')).sort((a, b) => b.length - a.length)) { await store.removeFolder(x); folders = folders.filter(y => y !== x) }
  }).catch(e => fail('Its pages are in the trash, but the folder holds other files, so it was kept.', e))
  if (!f.includes('/') && settings.project === f) return goProject(projects()[0] || '')
  cur ? list() : show1()
}

/* ---------- sidebar: the subjects and pages of one project ---------- */
function showSide(on) { settings.side = on; document.body.classList.toggle('side', on); if (!narrow.matches) keep() }
const allFolders = () => {
  const out = new Set()
  for (const f of [...folders, ...live().map(n => n.folder)]) { if (!f) continue; const [p, s] = T.levels(f); out.add(p); if (s) out.add(f) }
  return [...out].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
}
function reveal(f) {
  const p = T.levels(f || '')[0]
  if (p !== DAILY) settings.project = p
  settings.closed = settings.closed.filter(x => x !== f); keep()
}
function row(n, depth = 0) {
  const b = el('button', 'note d' + depth + (cur && cur.path === n.path && !cur.draft ? ' on' : ''), n.title)
  b.title = n.title; b.onclick = () => open(n.path)
  b.oncontextmenu = e => { e.preventDefault(); openMenu(noteMenu(n, true), { x: e.clientX, y: e.clientY }) }
  b.draggable = !inTrash(n.path); b.ondragstart = e => e.dataTransfer.setData('tipan/note', n.path)
  return b
}
const draftRow = depth => { const b = el('button', 'note on d' + depth, 'New page'); b.onclick = () => ed.editor.commands.focus(); return b }
const dropOn = (node, folder) => {
  node.ondragover = e => { if (e.dataTransfer.types.includes('tipan/note')) { e.preventDefault(); node.classList.add('drop') } }
  node.ondragleave = () => node.classList.remove('drop')
  node.ondrop = e => { node.classList.remove('drop'); const n = notes.get(e.dataTransfer.getData('tipan/note')); if (n && n.folder !== folder) { e.preventDefault(); moveTo(n, folder) } }
}
const svg = d => { const i = document.createElement('template'); i.innerHTML = `<svg viewBox="0 0 20 20"><path d="${d}"/></svg>`; return i.content.firstChild }
function subjectRow(f, name) {
  const shut = settings.closed.includes(f), r = el('div', 'fold' + (shut ? ' shut' : ''))
  const t = el('button', 'name'); t.append(svg('M8 6l4 4-4 4'), el('span', '', name)); t.title = name; t.setAttribute('aria-expanded', !shut)
  t.onclick = () => { settings.closed = shut ? settings.closed.filter(x => x !== f) : [...settings.closed, f]; keep(); list() }
  const more = [{ label: 'New page', run: () => create('', f) }, null, { label: 'Rename', run: () => renameFolder(f) }, { label: 'Delete subject', danger: true, run: () => removeFolder(f) }]
  const m = el('button', 'act'); m.append(svg('M5.5 10h.01M10 10h.01M14.5 10h.01')); m.classList.add('dots'); m.setAttribute('aria-label', `Options for ${name}`); m.onclick = () => openMenu(more, m)
  const a = el('button', 'act'); a.append(svg('M10 5.5v9M5.5 10h9')); a.title = 'New page'; a.setAttribute('aria-label', `New page in ${name}`); a.onclick = () => create('', f)
  r.oncontextmenu = e => { e.preventDefault(); openMenu(more, { x: e.clientX, y: e.clientY }) }
  dropOn(r, f); r.append(t, m, a); return r
}
function list() {
  const box = $('list'), top = box.scrollTop; box.replaceChildren()
  $('trash').classList.toggle('on', view === 'trash')
  if (view === 'trash') {
    const t = [...notes.values()].filter(n => inTrash(n.path)).sort((a, b) => b.mtime - a.mtime), h = el('div', 'group', 'Trash')
    if (t.length) { const x = el('button', '', 'Empty trash'); x.onclick = emptyTrash; h.append(x) }
    const back = el('button', 'back', 'Back to pages'); back.onclick = () => { view = 'notes'; cur && inTrash(cur.path) ? show1() : list() }
    box.append(back, h, ...t.map(n => row(n))); if (!t.length) box.append(el('p', 'none', 'Deleted pages show up here.')); return
  }
  const p = settings.project || '', mine = live().filter(n => T.levels(n.folder)[0] === p), all = mine
  const pins = mine.filter(n => meta.pinned.includes(n.path)), draft = cur?.draft && T.levels(cur.folder)[0] === p ? cur.folder : null
  $('project').replaceChildren(el('span', '', p || (projects().length ? 'Loose pages' : 'No project yet')), svg('M7 8l3-3 3 3M7 12l3 3 3-3'))
  if (pins.length) box.append(el('div', 'group', 'Pinned'), ...pins.map(n => row(n)), el('div', 'gap'))
  const add = (label, run) => { const b = el('button', 'newp'); b.append(svg('M10 5.5v9M5.5 10h9'), label); b.onclick = run; return b }
  if (p) {
    const subs = allFolders().filter(f => f.startsWith(p + '/')); if (draft && draft !== p && !subs.includes(draft)) subs.push(draft)
    for (const f of subs) {
      box.append(subjectRow(f, T.levels(f)[1])); if (settings.closed.includes(f)) continue
      const kids = el('div', 'kids'), pages = mine.filter(n => n.folder === f)
      if (draft === f) kids.append(draftRow(1)); kids.append(...pages.map(n => row(n, 1)))
      if (!pages.length && draft !== f) { const b = el('button', 'note d1 faint', 'Add a page'); b.onclick = () => create('', f); kids.append(b) }
      box.append(kids)
    }
  }
  const direct = el('div', 'direct'); if (draft === p) direct.append(draftRow(0))
  direct.append(...mine.filter(n => n.folder === p).map(n => row(n))); dropOn(direct, p); box.append(direct)
  box.append(add('New page', () => create('', p))); if (p) box.append(add('New subject', () => newSubject(p)))
  const tags = new Map(); for (const n of all) for (const t of n.tags) tags.set(t, (tags.get(t) || 0) + 1)
  if (tags.size) {
    const w = el('div', 'tags')
    for (const [t] of [...tags].sort((a, b) => b[1] - a[1]).slice(0, 20)) { const b = el('button', '', '#' + t); b.onclick = () => palette('#' + t); w.append(b) }
    box.append(el('div', 'group', 'Tags'), w)
  }
  box.scrollTop = top
}
async function emptyTrash() {
  const t = [...notes.keys()].filter(inTrash)
  if (!await confirmBox('Empty the trash?', `${t.length} ${t.length === 1 ? 'page' : 'pages'} will be deleted for good. This can't be undone.`, 'Delete for good')) return
  try { for (const p of t) { await store.remove(p); notes.delete(p); delete meta.trash[p] } } catch (e) { fail('Some pages could not be deleted.', e) }
  await saveMeta(); view = 'notes'; if (cur && inTrash(cur.path)) show1(); list()
}
function head() {
  const w = $('where'); w.replaceChildren()
  if (cur && inTrash(cur.path)) w.append(el('span', '', 'In trash'))
  else if (cur) for (const [i, part] of T.levels(cur.folder).filter(Boolean).entries()) {
    const f = i ? cur.folder : part, b = el('button', '', part); if (i) w.append(el('i', '', '/'))
    b.onclick = () => { showSide(true); view = 'notes'; reveal(f); list() }; w.append(b)
  }
  document.title = (cur?.title || 'New page') + ' | Tipan'
  const b = $('back'); b.hidden = true
  if (!cur || cur.draft || inTrash(cur.path)) return
  const t = cur.title.toLowerCase(), from = live().filter(n => n.path !== cur.path && T.linksOf(n.text).has(t))
  if (from.length) { b.replaceChildren(el('h2', '', 'Linked from'), ...from.map(n => { const x = el('button', '', n.title); x.onclick = () => open(n.path); return x })); b.hidden = false }
}
function count() {
  const s = ed.editor.state, sel = s.selection, text = sel.empty ? s.doc.textBetween(0, s.doc.content.size, ' ', ' ') : s.doc.textBetween(sel.from, sel.to, ' ', ' ')
  const n = T.wordCount(text); $('count').textContent = n ? `${n.toLocaleString()} ${n === 1 ? 'word' : 'words'}${sel.empty ? '' : ' selected'}` : ''
}

// Headings of the current page, shown where the window has room for them.
let outTimer
const outlineSoon = () => { clearTimeout(outTimer); outTimer = setTimeout(outline, 400) }
function outline() {
  const o = $('outline'), hs = [...$('editor').querySelectorAll('.ProseMirror > :is(h1,h2,h3)')].slice(1).filter(h => h.textContent.trim())
  o.hidden = hs.length < 2
  o.replaceChildren(...hs.map(h => { const b = el('button', h.tagName.toLowerCase(), h.textContent); b.onclick = () => h.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); return b }))
}

/* ---------- menus ---------- */
function noteMenu(n, fromList) {
  if (inTrash(n.path)) return [{ label: 'Restore', run: () => restore(n.path) }, { label: 'Delete for good', danger: true, run: async () => {
    if (!await confirmBox('Delete this page for good?', `"${n.title}" can't be recovered afterwards.`, 'Delete for good')) return
    try { await store.remove(n.path); notes.delete(n.path); delete meta.trash[n.path]; await saveMeta(); if (cur?.path === n.path) show1(); list() } catch (e) { fail('The page could not be deleted.', e) }
  } }]
  const pinned = meta.pinned.includes(n.path), act = f => async () => { if (cur?.path !== n.path) await open(n.path); else await save(); f() }
  return [
    !n.draft && { label: pinned ? 'Unpin' : 'Pin to top', run: () => { meta.pinned = pinned ? meta.pinned.filter(p => p !== n.path) : [...meta.pinned, n.path]; saveMeta(); list() } },
    !n.draft && { label: 'Move to', run: () => setTimeout(() => openMenu([
      ...allFolders().filter(f => f !== n.folder).sort((a, b) => (T.levels(b)[0] === settings.project) - (T.levels(a)[0] === settings.project)).map(f => ({ label: f.replace('/', ' / '), run: () => moveTo(n, f) })),
      n.folder && { label: 'Loose pages', run: () => moveTo(n, '') }, { label: 'New project…', run: () => newProject(n) }
    ].filter(Boolean), fromList ? $('list') : $('more'))) },
    { label: 'Insert image', run: act(() => $('imgfile').click()) },
    null,
    { label: 'Copy as Markdown', run: act(async () => { await navigator.clipboard.writeText(cur.text || ed.markdown()); toast('Copied') }) },
    { label: 'Save as Markdown', run: act(() => exportNote('md')) },
    { label: 'Save as web page', run: act(() => exportNote('html')) },
    { label: 'Print or save as PDF', key: MOD + 'P', run: act(() => print()) },
    null,
    { label: 'Focus mode', key: MOD + '.', run: focusMode },
    { label: 'Move to trash', danger: true, run: () => trashNote(n) }
  ].filter(x => x !== false)
}
async function exportNote(kind) {
  const name = T.fileName(cur.title || 'Untitled') + '.' + kind
  let data = front + ed.markdown()
  if (kind === 'html') {
    const d = new DOMParser().parseFromString(ed.editor.getHTML(), 'text/html')
    for (const i of d.images) try { const b = await (await fetch(await imageUrl(i.getAttribute('src')))).blob(); i.src = await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b) }) } catch {}
    data = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${T.esc(cur.title)}</title><style>body{font:18px/1.65 Mukta,"Segoe UI",system-ui,sans-serif;max-width:680px;margin:64px auto;padding:0 20px;color:#1b2540}mark{background:#FFEE9C;color:inherit;border-radius:.2em;padding:.06em .14em}mark.orange{background:#FFD9AE}mark.pink{background:#FFD0DD}mark.purple{background:#E4D7FF}mark.blue{background:#CBE4FF}mark.green{background:#CBEFCB}span.red{color:#C0312A}span.orange{color:#A84B00}span.green{color:#22703A}span.blue{color:#1B59B8}span.purple{color:#7338B8}span.pink{color:#B52769}span.grey{color:#6B6B68}img{max-width:100%}pre{background:#eef2f8;padding:16px;overflow:auto;font-size:15px}table{border-collapse:collapse}td,th{border:1px solid #c9d3e3;padding:4px 10px;text-align:left}blockquote{margin:0;padding-left:18px;border-left:2px solid #d8365f}ul[data-type=taskList]{list-style:none;padding:0}ul[data-type=taskList] li{display:flex;gap:10px}ul[data-type=taskList] p{margin:0}</style></head><body>${d.body.innerHTML}</body></html>`
  }
  try { if (await store.saveFile(name, data)) toast('Saved ' + name) } catch (e) { fail('The file could not be saved there. Try another folder.', e) }
}
async function backup() {
  await leave()
  const { zipSync, strToU8 } = await import('fflate'), out = {}, missing = []
  for (const n of live()) {
    out[n.path] = strToU8(n.text)
    for (const m of n.text.matchAll(/\((attachments\/[^)\s]+)/g)) try { out[m[1]] = [await store.readImage(m[1]), { level: 0 }] } catch { missing.push(m[1]) }
  }
  const d = new Date().toLocaleDateString('en-CA')
  try { if (await store.saveFile(`tipan-backup-${d}.zip`, zipSync(out))) toast(missing.length ? `Backup saved, but ${missing.length} images were missing` : 'Backup saved') } catch (e) { fail('The backup could not be saved there.', e) }
}
async function importFiles(files) {
  await leave()
  const { unzipSync, strFromU8 } = await import('fflate'); let n = 0, bad = 0
  const add = async (path, text) => {
    const folder = T.folderOf(path).split('/').filter(p => p && !p.startsWith('.')).map(T.fileName).join('/')
    const p = T.uniquePath(folder, path.split('/').pop().replace(/\.(md|markdown|txt)$/i, ''), notes.keys())
    if (folder && !folders.includes(folder)) { await store.addFolder(folder); folders.push(folder) }
    put(p, text, await store.write(p, text)); n++
  }
  for (const f of files) try {
    if (!/\.zip$/i.test(f.name)) { await add(f.name, await f.text()); continue }
    for (const [p, b] of Object.entries(unzipSync(new Uint8Array(await f.arrayBuffer())))) {
      if (/^attachments\/[\w.-]+\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i.test(p)) await store.saveImage(p.slice(12), b).catch(() => {})
      else if (/\.(md|markdown|txt)$/i.test(p)) await add(p, strFromU8(b))
    }
  } catch (e) { bad++; console.error(e) }
  list(); toast(`Added ${n} ${n === 1 ? 'page' : 'pages'}${bad ? `. ${bad} ${bad === 1 ? 'file' : 'files'} could not be read` : ''}`)
}
function applyLook() {
  const r = document.documentElement
  settings.theme === 'system' ? delete r.dataset.theme : r.dataset.theme = settings.theme
  r.style.setProperty('--size', settings.size + 'px'); r.style.setProperty('--width', settings.width + 'px'); keep()
  const c = getComputedStyle(r), dark = c.colorScheme === 'dark'
  store.titlebar(c.getPropertyValue('--paper').trim(), c.getPropertyValue('--ink').trim(), dark).catch(() => {})
}
const setLook = (k, v) => { settings[k] = v; applyLook() }
async function settingsSheet() {
  const where = isDesktop ? await store.root() : '', have = await version()
  sheet((d, close) => {
    const pick = (label, key, opts) => {
      const r = el('div', 'set'), g = el('div', 'seg'); g.setAttribute('role', 'group'); g.setAttribute('aria-label', label)
      for (const [name, v] of opts) { const b = el('button', settings[key] === v ? 'on' : '', name); b.onclick = () => { setLook(key, v); g.querySelector('.on')?.classList.remove('on'); b.classList.add('on') }; g.append(b) }
      r.append(el('span', '', label), g); return r
    }
    const act = (label, text, buttons) => { const r = el('div', 'set'), g = el('div', 'acts'); for (const [n, f] of buttons) { const b = el('button', '', n); b.onclick = () => { close(); f() }; g.append(b) } const s = el('span', '', label); if (text) s.append(el('small', '', text)); r.append(s, g); return r }
    d.append(el('h2', '', 'Settings'),
      pick('Theme', 'theme', [['System', 'system'], ['Light', 'light'], ['Dark', 'dark']]),
      pick('Text size', 'size', [['Small', 15], ['Medium', 17], ['Large', 20]]),
      pick('Line width', 'width', [['Narrow', 620], ['Normal', 760], ['Wide', 1040]]),
      isDesktop ? act('Notes folder', where, [['Open', store.openRoot], ['Change', changeRoot]]) : act('Storage', 'Pages are kept in this browser only. Save a backup now and then.', []),
      act('Backup', 'Every page and image in one zip', [['Save backup', backup], ['Import', () => $('files').click()]]),
      act('Keyboard shortcuts', '', [['Show', shortcuts]]),
      ...isDesktop ? [act('Updates', 'You have version ' + have, [['Check now', () => checkNow(toast)]])] : [])
    const row = el('div', 'row'), ok = el('button', 'main', 'Done'); ok.onclick = close; row.append(ok); d.append(row)
  })
}
async function changeRoot() {
  await leave()
  try { if (await store.chooseRoot()) { cur = null; meta = { pinned: [], trash: {}, ...await store.readMeta() }; await reload(); show1() } } catch (e) { fail('That folder could not be used. Choose another.', e) }
}
function shortcuts() {
  const k = [['Search every page', MOD + 'K'], ['New page', NEW_KEY], ["Today's note", MOD + 'J'], ['Back, forward', 'Alt+←, Alt+→'], ['Show or hide sidebar', MOD + '\\'], ['Focus mode', MOD + '.'], ['Print or save as PDF', MOD + 'P'],
    ['Bold, italic, link', `${MOD}B, ${MOD}I, ${MOD}L`], ['Add a block', '/'], ['Link to a page', '[['], ['Heading', '# then space'], ['Checklist', '[ ] then space'], ['Highlight in the last colour', MOD + 'Shift+H'], ['Highlight while typing', '==text=='], ['Code block', '``` then space'], ['Open a web link', MOD + 'click']]
  sheet((d, close) => {
    const t = el('dl'); for (const [a, b] of k) t.append(el('dt', '', a), el('dd', '', b))
    const r = el('div', 'row'), ok = el('button', 'main', 'Done'); ok.onclick = close; r.append(ok); d.append(el('h2', '', 'Keyboard shortcuts'), t, r)
  })
}
function focusMode() { document.body.classList.toggle('focus'); ed.editor.commands.focus() }

matchMedia('(prefers-color-scheme:dark)').addEventListener('change', applyLook)

/* ---------- selection toolbar ---------- */
const askLink = async () => {
  const c = ed.editor, now = c.getAttributes('link').href || '', { from, to } = c.state.selection
  let u = await askText(now ? 'Edit link' : 'Add link', now, 'Save link'); if (!u) return
  if (!/^[a-z][a-z\d+.-]*:/i.test(u)) u = 'https://' + u
  const ch = c.chain().focus().setTextSelection({ from, to })
  from === to && !now ? ch.insertContent({ type: 'text', text: u, marks: [{ type: 'link', attrs: { href: u } }] }).run() : ch.extendMarkRange('link').setLink({ href: u }).run()
}
const marks = [['B', 'bold', 'Bold', c => c.toggleBold()], ['I', 'italic', 'Italic', c => c.toggleItalic()], ['S', 'strike', 'Strikethrough', c => c.toggleStrike()], ['<>', 'code', 'Code', c => c.toggleCode()]]
const fmt = el('div', 'fmt'); $('bubble').append(fmt)
for (const [t, name, label, run] of marks) {
  const b = el('button', 'm-' + name, t); b.title = label; b.setAttribute('aria-label', label); b.onpointerdown = e => e.preventDefault()
  b.onclick = () => { run(ed.editor.chain().focus()).run(); bubble() }; fmt.append(b)
}
{ const b = el('button', 'm-link', 'Link'); b.onpointerdown = e => e.preventDefault(); b.onclick = askLink; fmt.append(b) }

/* ---------- colour: swatches for a selection, or a pen to keep hold of ---------- */
const attr = (kind, color) => ({ color: kind === 'highlight' && color === 'yellow' ? null : color })
const has = (kind, color) => ed.editor.isActive(kind) && (ed.editor.getAttributes(kind).color || 'yellow') === color
function paint(kind, color, toggle = true) {
  const c = ed.editor.chain().focus()
  if (!kind) c.unsetMark('highlight').unsetMark('ink')
  else if (toggle && has(kind, color)) c.unsetMark(kind)
  else { c.setMark(kind, attr(kind, color)); if (kind === 'highlight') { settings.hl = color; keep() } }
  c.run()
}
function swatches(kind, choose) {
  return (kind === 'highlight' ? HIGHLIGHTS : INKS).map(color => {
    const b = el('button', `s-${kind}-${color}`), label = `${color[0].toUpperCase() + color.slice(1)} ${kind === 'ink' ? 'text' : 'highlight'}`
    if (kind === 'ink') { b.textContent = 'A'; b.style.color = `var(--i-${color})` } else { const i = el('i'); i.style.setProperty('--c', `var(--h-${color})`); b.append(i) }
    b.title = label; b.setAttribute('aria-label', label); b.onpointerdown = e => e.preventDefault(); b.onclick = () => choose(kind, color); return b
  })
}
const clearer = choose => { const b = el('button', 's-clear'); b.append(svg('M5 5l10 10M15 5L5 15')); b.title = 'Remove colour'; b.setAttribute('aria-label', 'Remove colour'); b.onpointerdown = e => e.preventDefault(); b.onclick = () => choose('', ''); return b }
const pick1 = (kind, color) => { paint(kind, color); bubble() }
{ const r = el('div', 'pens'); r.append(...swatches('highlight', pick1), el('hr'), ...swatches('ink', pick1), el('hr'), clearer(pick1)); $('bubble').append(r) }

let pen = null, swiping = false
function hold(kind, color) {
  $('pens').hidden = true
  if (!ed.editor.state.selection.empty) { paint(kind, color); return }
  pen = { kind, color }; $('main').dataset.pen = kind || 'clear'
  const v = kind ? `var(--${kind === 'ink' ? 'i' : 'h'}-${color})` : 'var(--soft)'; $('main').style.setProperty('--pen', v)
  $('pen').classList.add('on'); $('bubble').hidden = true; ed.editor.commands.focus()
  toast(kind ? 'Select text to colour it. Press Esc when done.' : 'Select text to remove its colour. Press Esc when done.')
}
function drop() { pen = null; delete $('main').dataset.pen; $('pen').classList.remove('on'); $('pens').hidden = true }
{
  const line = (label, ...items) => { const r = el('div', 'pens'); r.append(...items); $('pens').append(el('p', '', label), r) }
  line('Highlighter', ...swatches('highlight', hold)); line('Text colour', ...swatches('ink', hold), el('hr'), clearer(hold))
}
$('pen').title = 'Highlighter and text colour'
$('pen').onpointerdown = e => e.preventDefault()
$('pen').onclick = () => {
  if (pen) return drop()
  if (!$('pens').hidden) { $('pens').hidden = true; return }
  const p = $('pens'), r = $('pen').getBoundingClientRect(); $('bubble').hidden = true; p.hidden = false
  p.style.left = Math.max(8, Math.min(r.right - p.offsetWidth, innerWidth - p.offsetWidth - 8)) + 'px'; p.style.top = r.bottom + 6 + 'px'
}
addEventListener('pointerdown', e => { if (!$('pens').contains(e.target) && !$('pen').contains(e.target)) $('pens').hidden = true; swiping = !!pen && $('editor').contains(e.target) })
addEventListener('pointerup', () => { if (!pen || !swiping) return; swiping = false; setTimeout(() => {
  const s = ed.editor.state.selection; if (!pen || s.empty || s.node || !ed.editor.isEditable) return
  paint(pen.kind, pen.color, false); ed.editor.commands.setTextSelection(s.to)
}) })
function bubble() {
  count()
  const v = ed.editor.view, s = ed.editor.state.selection, b = $('bubble')
  if (pen || s.empty || s.node || !v.hasFocus() || !ed.editor.isEditable || s.$from.parent.type.spec.code) { b.hidden = true; return }
  b.hidden = false
  for (const [, name] of marks) b.querySelector('.m-' + name).classList.toggle('on', ed.editor.isActive(name))
  for (const [kind, names] of [['highlight', HIGHLIGHTS], ['ink', INKS]]) for (const c of names) $('bubble').querySelector(`.s-${kind}-${c}`).classList.toggle('on', has(kind, c))
  const a = v.coordsAtPos(s.from), z = v.coordsAtPos(s.to), mid = a.top === z.top ? (a.left + z.left) / 2 : a.left + 60
  b.style.left = Math.max(8, Math.min(mid - b.offsetWidth / 2, innerWidth - b.offsetWidth - 8)) + 'px'
  b.style.top = (a.top - b.offsetHeight - 8 < 8 ? z.bottom + 8 : a.top - b.offsetHeight - 8) + 'px'
}

/* ---------- "/" blocks and "[[" links ---------- */
const blocks = [
  ['Heading', c => c.setHeading({ level: 2 })], ['Small heading', c => c.setHeading({ level: 3 })], ['Checklist', c => c.toggleTaskList()], ['Bullet list', c => c.toggleBulletList()],
  ['Numbered list', c => c.toggleOrderedList()], ['Quote', c => c.toggleBlockquote()], ['Code block', c => c.setCodeBlock()], ['Table', c => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true })],
  ['Divider', c => c.setHorizontalRule()], ['Image', c => c, () => $('imgfile').click()], ['Date', c => c.insertContent(new Date().toLocaleDateString(undefined, { dateStyle: 'long' }))]
]
const tableBlocks = [['Add row below', c => c.addRowAfter()], ['Add column right', c => c.addColumnAfter()], ['Delete row', c => c.deleteRow()], ['Delete column', c => c.deleteColumn()], ['Delete table', c => c.deleteTable()]]
let sug = null
const closeSuggest = () => { sug = null; $('suggest').hidden = true }
function suggest() {
  if (!ed) return
  const s = ed.editor.state.selection, p = s.$from.parent
  if (!s.empty || !p.isTextblock || p.type.spec.code || !ed.editor.view.hasFocus()) return closeSuggest()
  const before = p.textBetween(0, s.$from.parentOffset, '\n', '\ufffc'); let m, items
  if (m = /\[\[([^[\]]*)$/.exec(before)) {
    const q = m[1].toLowerCase(), hit = live().filter(n => n !== cur && n.title.toLowerCase().includes(q)).slice(0, 7)
    const ins = t => c => c.insertContent({ type: 'text', text: `[[${t}]] ` })
    items = hit.map(n => [n.title, ins(n.title)])
    if (m[1].trim() && !byTitle(m[1])) items.push([`New page "${m[1].trim()}"`, ins(m[1].trim())])
  } else if (m = /(?:^|\s)\/([a-z ]{0,16})$/i.exec(before)) {
    const q = m[1].toLowerCase(); items = [...ed.editor.isActive('table') ? tableBlocks : [], ...blocks].filter(b => b[0].toLowerCase().includes(q)); m[0] = m[0].trimStart()
  }
  if (!items?.length) return closeSuggest()
  sug = { items, i: Math.min(sug?.i || 0, items.length - 1), from: s.from - m[0].length, to: s.from }
  const b = $('suggest'); b.hidden = false
  b.replaceChildren(...items.map((it, i) => { const x = el('button', i === sug.i ? 'on' : '', it[0]); x.setAttribute('role', 'option'); x.onpointerdown = e => { e.preventDefault(); pick(i) }; return x }))
  const a = ed.editor.view.coordsAtPos(sug.from)
  b.style.left = Math.min(a.left, innerWidth - b.offsetWidth - 8) + 'px'
  b.style.top = (a.bottom + b.offsetHeight + 12 > innerHeight ? a.top - b.offsetHeight - 6 : a.bottom + 6) + 'px'
  b.children[sug.i]?.scrollIntoView({ block: 'nearest' })
}
function pick(i) { const { items, from, to } = sug, it = items[i]; closeSuggest(); it[1](ed.editor.chain().focus().deleteRange({ from, to })).run(); closeSuggest(); it[2]?.() }
function suggestKey(e) {
  if (!sug) return false
  const n = sug.items.length
  if (e.key === 'ArrowDown') sug.i = (sug.i + 1) % n
  else if (e.key === 'ArrowUp') sug.i = (sug.i - 1 + n) % n
  else if (e.key === 'Enter' || e.key === 'Tab') { pick(sug.i); return true } else if (e.key === 'Escape') { closeSuggest(); return true } else return false
  suggest(); return true
}

/* ---------- search ---------- */
let hits = [], at = 0
function search() {
  const raw = $('q').value.trim(), words = raw.toLowerCase().split(/\s+/).filter(Boolean)
  hits = live().map(n => {
    const t = n.title.toLowerCase(), x = n.text.toLowerCase()
    if (!words.every(w => t.includes(w) || x.includes(w))) return null
    return { n, s: words.reduce((a, w) => a + (t.startsWith(w) ? 4 : t.includes(w) ? 2 : 0), 0) }
  }).filter(Boolean).sort((a, b) => b.s - a.s || b.n.mtime - a.n.mtime).slice(0, 30).map(h => ({ n: h.n }))
  if (raw && !raw.startsWith('#') && !byTitle(raw)) hits.push({ make: raw })
  at = 0; drawHits(words)
}
function drawHits(words) {
  const mark = (s, w) => { const o = el('span'); let i = -1, k = ''; for (const x of w) { const j = s.toLowerCase().indexOf(x); if (j >= 0 && (i < 0 || j < i)) { i = j; k = x } } if (i < 0) o.textContent = s; else o.append(s.slice(0, i), el('mark', '', s.slice(i, i + k.length)), s.slice(i + k.length)); return o }
  $('hits').replaceChildren(...hits.map((h, i) => {
    const b = el('button', i === at ? 'on' : ''); b.setAttribute('role', 'option'); b.onclick = () => go(i); b.onpointermove = () => { if (at !== i) { at = i; mov() } }
    if (h.make) { b.append(el('span', '', `Create "${h.make}"`)); return b }
    const t = el('span', 't'); t.append(mark(h.n.title, words)); if (h.n.folder) t.append(el('small', '', h.n.folder.replace('/', ' / '))); b.append(t)
    const body = T.plain(T.splitFront(h.n.text)[1].replace(/^#+ .*\n/, '')).replace(/\s+/g, ' '), low = body.toLowerCase(), f = words.map(w => low.indexOf(w)).filter(x => x >= 0)
    const near = f.length ? Math.max(0, Math.min(...f) - 30) : 0, start = near ? body.indexOf(' ', near) + 1 : 0, sn = (start ? '…' : '') + body.slice(start, start + 110)
    if (sn) { const s = mark(sn, words); s.className = 'sn'; b.append(s) } return b
  }))
}
const mov = () => [...$('hits').children].forEach((c, i) => { c.classList.toggle('on', i === at); if (i === at) c.scrollIntoView({ block: 'nearest' }) })
const go = i => { const h = hits[i]; $('palette').close(); if (h) h.make ? create(h.make) : open(h.n.path) }
const palette = async (q = '') => { if ($('palette').open) return $('palette').close(); await save(); $('q').value = typeof q === 'string' ? q : ''; search(); $('palette').showModal(); $('q').focus() }
$('q').oninput = search
$('q').onkeydown = e => { if (e.key === 'ArrowDown') at = (at + 1) % hits.length; else if (e.key === 'ArrowUp') at = (at - 1 + hits.length) % hits.length; else if (e.key === 'Enter') { e.preventDefault(); return go(at) } else return; e.preventDefault(); mov() }
$('palette').addEventListener('click', e => { if (e.target === $('palette')) $('palette').close() })

/* ---------- wiring ---------- */
$('new').title = `New page (${NEW_KEY})`; $('toggle').title = `Show or hide sidebar (${MOD}\\)`; $('findkey').textContent = MOD + 'K'; $('find').onclick = () => palette()
$('new').onclick = () => create(); $('today').onclick = today; $('settings').onclick = settingsSheet
$('project').onclick = () => {
  const now = settings.project || ''
  openMenu([
    ...projects().map(p => ({ label: p, on: p === now, run: () => goProject(p) })),
    (!now || live().some(n => !n.folder)) && projects().length > 0 && { label: 'Loose pages', on: !now, run: () => goProject('') },
    projects().length > 0 && null,
    now && { label: 'Rename project', run: () => renameFolder(now) },
    { label: 'New project…', run: () => newProject() },
    now && { label: 'Delete project', danger: true, run: () => removeFolder(now) }
  ].filter(x => x === null || x), $('project'))
}
$('trash').onclick = () => { view = view === 'trash' ? 'notes' : 'trash'; list() }
$('toggle').onclick = () => showSide(!document.body.classList.contains('side')); $('scrim').onclick = () => showSide(false)
$('more').onclick = () => cur && openMenu(noteMenu(cur), $('more'))
$('files').onchange = e => { importFiles([...e.target.files]); e.target.value = '' }
$('imgfile').onchange = e => { ed.addImages([...e.target.files]); e.target.value = '' }
$('scroll').addEventListener('scroll', () => { $('bubble').hidden = true; closeSuggest() }, { passive: true })
$('scroll').addEventListener('mousedown', e => { if (e.target === $('scroll') || e.target === $('page')) { e.preventDefault(); ed.editor.commands.focus('end') } })
addEventListener('keydown', e => {
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(); let f
  if (mod && !e.altKey && !e.shiftKey) f = { k: () => palette(), j: today, n: () => create(), l: askLink, '\\': $('toggle').onclick, '.': focusMode, s: async () => { await leave(); toast('Saved') } }[k]
  else if (mod && e.shiftKey && !e.altKey && k === 'h') f = () => { if (!ed.editor.state.selection.empty) paint('highlight', settings.hl || 'yellow') }
  else if (e.key === 'Escape' && (pen || !$('pens').hidden) && !document.querySelector('dialog[open]')) f = drop
  else if (e.altKey && !mod && e.code === 'KeyN') f = () => create()
  else if (e.altKey && !mod && !e.shiftKey && k === 'arrowleft') f = goBack
  else if (e.altKey && !mod && !e.shiftKey && k === 'arrowright') f = goForward
  else if (e.key === 'Escape' && document.body.classList.contains('focus') && !document.querySelector('dialog[open]')) f = focusMode
  if (!f || (document.querySelector('dialog[open]') && k !== 'k')) return
  e.preventDefault(); e.stopPropagation(); f()
}, true)
// The back and forward buttons on a mouse.
for (const t of ['mousedown', 'mouseup', 'auxclick']) addEventListener(t, e => { if (e.button !== 3 && e.button !== 4) return; e.preventDefault(); if (t === 'mouseup' && !document.querySelector('dialog[open]')) e.button === 3 ? goBack() : goForward() }, true)
addEventListener('dragover', e => e.preventDefault())
addEventListener('drop', e => { const f = [...e.dataTransfer?.files || []].filter(f => /\.(md|markdown|txt|zip)$/i.test(f.name)); e.preventDefault(); if (f.length) importFiles(f) })

// Pick up edits made elsewhere (VS Code, OneDrive, another tab) when the window comes back.
addEventListener('focus', () => lock(async () => {
  if (dirty || !cur || cur.draft) return
  const was = cur; await reload()
  if (dirty) { if (!notes.has(was.path)) put(was.path, was.text, was.mtime); return }
  const now = notes.get(was.path)
  if (!now) { cur = null; show1() } else if (now.text !== was.text) show(now); else { cur = now; list(); head() }
}).catch(e => console.error(e)))
store.onClose(leave)

async function start() {
  applyLook(); showSide(narrow.matches ? false : settings.side)
  meta = { pinned: [], trash: {}, ...await store.readMeta().catch(() => ({})) }
  await reload()
  if (!notes.size && !localStorage.getItem('tipan.seen')) {
    const t = `# Welcome to Tipan\n\nClick anywhere and type. It saves as you go.\n\nPages live inside subjects, and subjects live inside projects. This page is in **Getting started / Basics**.\n\n- [ ] Press / on an empty line to add a checklist, table or code block\n- [ ] Press ${MOD}K to search every page\n- [ ] Type two square brackets to link one page to another\n- [ ] Write a #tag anywhere to group pages\n\n${isDesktop ? 'Each page is a plain Markdown file in your Documents/Tipan folder, so any other editor can open it.' : 'Pages stay in this browser. Save a backup from Settings now and then.'}\n`
    const f = 'Getting started/Basics', p = f + '/Welcome to Tipan.md'
    await store.addFolder(f); folders.push('Getting started', f); put(p, t, await store.write(p, t)); localStorage.setItem('tipan.seen', '1')
  }
  if (settings.project && !projects().includes(settings.project)) settings.project = null
  const last = notes.get(settings.last); last && !inTrash(last.path) ? show(last) : show1()
  document.body.classList.add('ready')
  startUpdates($('update'), leave, toast)
  if (!isDesktop) { navigator.storage?.persist?.(); if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js') }
}
start().catch(e => { document.body.classList.add('ready'); fail('Your notes could not be opened. Check that the notes folder still exists, then restart Tipan.', e); if (isDesktop) settingsSheet().catch(() => {}) })
