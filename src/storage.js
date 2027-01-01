// Two backends with the same shape: real .md files (desktop) or IndexedDB (browser).
import { createStore, get, set, del, entries } from 'idb-keyval'

export const isDesktop = '__TAURI_INTERNALS__' in window

async function desktop() {
  const { invoke } = await import('@tauri-apps/api/core')
  const dialog = await import('@tauri-apps/plugin-dialog')
  const opener = await import('@tauri-apps/plugin-opener')
  return {
    list: () => invoke('list'),
    read: path => invoke('read', { path }),
    write: (path, text, expected = null) => invoke('write', { path, text, expected }),
    move: (from, to) => invoke('move_note', { from, to }),
    remove: path => invoke('remove', { path }),
    addFolder: path => invoke('add_folder', { path }),
    removeFolder: path => invoke('remove_folder', { path }),
    renameFolder: (from, to) => invoke('rename_folder', { from, to }),
    titlebar: (bg, fg, dark) => invoke('titlebar', { bg, fg, dark }),
    readMeta: async () => JSON.parse(await invoke('read_meta') || '{}'),
    writeMeta: m => invoke('write_meta', { text: JSON.stringify(m, null, 1) }),
    saveImage: async (name, bytes) => invoke('save_image', bytes, { headers: { name: encodeURIComponent(name) } }),
    readImage: async path => new Uint8Array(await invoke('read_image', { path })),
    root: () => invoke('root'),
    openRoot: () => invoke('open_root'),
    async chooseRoot() {
      const path = await dialog.open({ directory: true, title: 'Choose a folder for your notes' })
      if (path) await invoke('set_root', { path })
      return !!path
    },
    async saveFile(name, data) {
      const ext = name.split('.').pop()
      const path = await dialog.save({ defaultPath: name, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] })
      if (!path) return false
      const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
      await invoke('export_file', bytes, { headers: { path: encodeURIComponent(path) } })
      return true
    },
    openUrl: url => opener.openUrl(url),
    async onClose(fn) {
      const { getCurrentWindow } = await import('@tauri-apps/api/window')
      const w = getCurrentWindow()
      w.onCloseRequested(async e => { e.preventDefault(); try { await fn() } finally { w.destroy() } })
    }
  }
}

function browser() {
  const notes = createStore('tipan-notes', 'kv'), files = createStore('tipan-files', 'kv'), misc = createStore('tipan-misc', 'kv')
  const folders = async () => await get('folders', misc) || []
  return {
    list: async () => ({ notes: (await entries(notes)).map(([path, n]) => ({ path, ...n })), folders: await folders() }),
    read: async path => (await get(path, notes))?.text,
    async write(path, text, expected = null) {
      if (expected !== null) { const n = await get(path, notes); if (n && n.mtime !== expected) throw 'conflict' }
      const mtime = Date.now(); await set(path, { text, mtime }, notes); return mtime
    },
    async move(from, to) { const n = await get(from, notes); if (n) { await set(to, n, notes); await del(from, notes) } },
    remove: path => del(path, notes),
    addFolder: async p => set('folders', [...new Set([...await folders(), p])], misc),
    removeFolder: async p => set('folders', (await folders()).filter(f => f !== p), misc),
    async renameFolder(from, to) {
      const swap = p => p === from ? to : p.startsWith(from + '/') ? to + p.slice(from.length) : p
      for (const [p, n] of await entries(notes)) if (swap(p) !== p) { await set(swap(p), n, notes); await del(p, notes) }
      await set('folders', [...new Set((await folders()).map(swap))], misc)
    },
    titlebar: async () => {},
    readMeta: async () => await get('meta', misc) || {},
    writeMeta: m => set('meta', m, misc),
    saveImage: (name, bytes) => set('attachments/' + name, bytes, files),
    readImage: async path => { const b = await get(path, files); if (!b) throw 'missing'; return b },
    async saveFile(name, data) {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([data])); a.download = name; a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 5000); return true
    },
    openUrl: url => window.open(url, '_blank', 'noopener'),
    onClose(fn) { addEventListener('pagehide', fn); document.addEventListener('visibilitychange', () => document.hidden && fn()) }
  }
}

export const store = isDesktop ? await desktop() : browser()
