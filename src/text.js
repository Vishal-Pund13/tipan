// Pure helpers: titles, file names, tags, links, Markdown tidying.

export const splitFront = t => {
  const m = /^---\r?\n[\s\S]*?\r?\n---\r?\n+/.exec(t)
  return m && /^[\w-]+\s*:/m.test(m[0]) ? [m[0], t.slice(m[0].length)] : ['', t]
}
export const plain = s => s.replace(/\\([\\`*_{}[\]()#+\-.!~|<>])/g, '$1').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/<\/?(?:mark|span)(?: class="[a-z]+")?>/g, '')
  .replace(/(?<!\[)\[([^[\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|~~|==|`/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim()

const base = p => p.split('/').pop().replace(/\.(md|markdown)$/i, '')
export const folderOf = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''

export const headingOf = text => {
  const line = splitFront(text)[1].split('\n').find(l => l.trim()) || ''
  const m = /^#{1,6}\s+(.+)/.exec(line)
  return m ? plain(m[1]).slice(0, 120) : ''
}
export const titleOf = (path, text) => {
  const h = headingOf(text)
  if (h) return h
  const b = base(path || 'Untitled')
  if (!/^Untitled( \d+)?$/.test(b)) return b
  const line = splitFront(text)[1].split('\n').map(l => plain(l.replace(/^[#>\-\s]+(\[.\])?/, ''))).find(Boolean)
  return line ? line.slice(0, 60) : 'Untitled'
}
export const fileName = title => {
  let n = title.replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '').replace(/^[. ]+/, '')
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n)) n += '_'
  return n || 'Untitled'
}
// Names the app uses itself can't be projects or subjects.
export const folderName = raw => { const n = fileName(raw.replace(/^\.+/, '')); return /^(attachments|node_modules)$/i.test(n) ? n + '_' : n }
// Project/Subject: anything deeper counts as part of the subject's name.
export const levels = f => { const i = f.indexOf('/'); return i < 0 ? [f, ''] : [f.slice(0, i), f.slice(i + 1)] }
export const uniquePath = (folder, title, taken) => {
  const low = new Set([...taken].map(p => p.toLowerCase())), stem = (folder ? folder + '/' : '') + fileName(title)
  let p = stem + '.md'
  for (let i = 2; low.has(p.toLowerCase()); i++) p = `${stem} ${i}.md`
  return p
}

// Run fn on prose only, leaving fenced and inline code untouched.
export const outsideCode = (md, fn) => md.split(/(^ *(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ *\2[^\n]*$)/m).map((part, i) =>
  i % 3 === 2 ? '' : i % 3 === 1 ? part : part.split(/(`+[^`\n]+`+)/).map((s, j) => j % 2 ? s : fn(s)).join('')).join('')

export const TAG = /(^|[\s(])#([\p{L}\p{M}_][\p{L}\p{M}\p{N}_/-]*)/gu
export const LINK = /\[\[([^[\]\n]+)\]\]/g
export const tagsOf = text => {
  const out = new Set()
  outsideCode(splitFront(text)[1].replace(/<\/?(?:mark|span)(?: class="[a-z]+")?>/g, ' '), s => { for (const m of s.matchAll(TAG)) out.add(m[2].toLowerCase()); return s })
  return [...out]
}
export const linksOf = text => {
  const out = new Set()
  outsideCode(text, s => { for (const m of s.matchAll(LINK)) out.add(m[1].trim().toLowerCase()); return s })
  return out
}
export const renameLinks = (text, from, to) => outsideCode(text, s =>
  s.replace(LINK, (m, t) => t.trim().toLowerCase() === from.toLowerCase() ? `[[${to}]]` : m))

// The serializer escapes defensively. Undo what is safe so the files read cleanly elsewhere.
export const tidy = md => outsideCode(md, s => s
  .replace(/\\\[\\\[([^\n]+?)\\\]\\\]/g, (m, t) => `[[${t.replace(/\\(.)/g, '$1')}]]`)
  .replace(/(?<=[\p{L}\p{N}])\\_(?=[\p{L}\p{N}])/gu, '_')
  .replace(/ \\\* /g, ' * ')
  .replace(/&lt;(?=[\s\d=-])/g, '<')
  .replace(/(?<=\S.*)&gt;/g, '>')
  .replace(/&amp;(?![a-z#]\w*;)/gi, '&')
  .replace(/\n{4,}/g, '\n\n\n')).replace(/^\n+/, '').replace(/\s*$/, '\n')

export const looksLikeMarkdown = t => /^(#{1,6} |[-*+] |\d+\. |> |```|\|.+\|)/m.test(t) || /\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\n]+\)/.test(t)
export const wordCount = t => (t.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’_-]*/gu) || []).length
export const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
