import { Editor, Extension } from '@tiptap/core'
import { EditorState, Plugin, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import StarterKit from '@tiptap/starter-kit'
import { Markdown } from '@tiptap/markdown'
import { TaskList, TaskItem } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import { Placeholder } from '@tiptap/extensions'
import Image from '@tiptap/extension-image'
import Highlight from '@tiptap/extension-highlight'
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight'
import { createLowlight } from 'lowlight'
import bash from 'highlight.js/lib/languages/bash'
import css from 'highlight.js/lib/languages/css'
import go from 'highlight.js/lib/languages/go'
import java from 'highlight.js/lib/languages/java'
import js from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import python from 'highlight.js/lib/languages/python'
import rust from 'highlight.js/lib/languages/rust'
import sql from 'highlight.js/lib/languages/sql'
import ts from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'
import { store } from './storage.js'
import { TAG, LINK, tidy, looksLikeMarkdown } from './text.js'

const lowlight = createLowlight({ bash, css, go, java, javascript: js, json, python, rust, sql, typescript: ts, xml, yaml })
const urls = new Map()
export const imageUrl = async src => {
  if (!src.startsWith('attachments/')) return src
  if (!urls.has(src)) {
    const type = src.endsWith('.svg') ? 'image/svg+xml' : 'image/' + src.split('.').pop().replace('jpg', 'jpeg')
    urls.set(src, URL.createObjectURL(new Blob([await store.readImage(src)], { type })))
  }
  return urls.get(src)
}

const LocalImage = Image.extend({
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('img')
      dom.alt = node.attrs.alt || ''
      imageUrl(node.attrs.src || '').then(u => { dom.src = u }, () => { dom.alt = `Image not found: ${node.attrs.src}` })
      return { dom }
    }
  }
})

// Colour #tags and [[note links]] without changing the text underneath.
const Inline = hooks => Extension.create({
  name: 'inlineMarks',
  addProseMirrorPlugins() {
    const scan = doc => {
      const out = []
      doc.descendants((node, pos, parent) => {
        if (!node.isText || parent.type.spec.code || node.marks.some(m => m.type.name === 'code')) return
        for (const m of node.text.matchAll(TAG)) {
          const a = pos + m.index + m[1].length
          out.push(Decoration.inline(a, a + m[2].length + 1, { class: 'tag', 'data-tag': m[2] }))
        }
        for (const m of node.text.matchAll(LINK)) {
          const a = pos + m.index, b = a + m[0].length
          out.push(Decoration.inline(a, a + 2, { class: 'brk' }), Decoration.inline(b - 2, b, { class: 'brk' }))
          out.push(Decoration.inline(a + 2, b - 2, { class: 'note-link', 'data-note': m[1].trim() }))
        }
      })
      return DecorationSet.create(doc, out)
    }
    return [new Plugin({
      state: { init: (_, s) => scan(s.doc), apply: (tr, old) => tr.docChanged ? scan(tr.doc) : old },
      props: {
        decorations(s) { return this.getState(s) },
        handleClick(view, pos, e) {
          const t = e.target.closest?.('[data-note],[data-tag],a[href]')
          if (!t) return false
          if (t.dataset.note) { hooks.openLink(t.dataset.note); return true }
          if (t.dataset.tag) { hooks.openTag(t.dataset.tag); return true }
          if (e.ctrlKey || e.metaKey) { store.openUrl(t.href); return true }
          return false
        }
      }
    })]
  }
})

export function createEditor(element, hooks) {
  const saveImage = async f => {
      const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace('svg+xml', 'svg')
      const name = `${new Date().toISOString().slice(0, 10)}-${Math.random().toString(36).slice(2, 8)}.${ext}`
      await store.saveImage(name, new Uint8Array(await f.arrayBuffer()))
      return 'attachments/' + name
  }
  const addImages = async files => {
    for (const f of files) try {
      const src = await saveImage(f)
      editor.chain().focus().insertContent({ type: 'image', attrs: { src, alt: '' } }).run()
    } catch (e) { hooks.error('The image could not be saved.', e) }
  }
  // Pasted HTML can carry images as blob: or data: addresses. Store them as files, or they are lost on restart.
  const localize = async () => {
    const found = new Set()
    editor.state.doc.descendants(n => { if (n.type.name === 'image' && /^(blob|data):/.test(n.attrs.src)) found.add(n.attrs.src) })
    for (const old of found) try {
      const src = await saveImage(await (await fetch(old)).blob()), tr = editor.state.tr
      editor.state.doc.descendants((n, pos) => { if (n.type.name === 'image' && n.attrs.src === old) tr.setNodeAttribute(pos, 'src', src) })
      editor.view.dispatch(tr)
    } catch (e) { hooks.error('A pasted image could not be saved.', e) }
  }
  const pictures = dt => [...dt?.files || []].filter(f => f.type.startsWith('image/'))

  const editor = new Editor({
    element,
    extensions: [
      StarterKit.configure({ underline: false, codeBlock: false, link: { openOnClick: false, HTMLAttributes: { title: 'Ctrl+click to open' } } }),
      Markdown, TaskList, TaskItem.configure({ nested: true }), TableKit.configure({ table: { resizable: false } }),
      LocalImage.configure({ inline: true, allowBase64: true }), Highlight, CodeBlockLowlight.configure({ lowlight }),
      Placeholder.configure({ showOnlyCurrent: false, placeholder: ({ node, pos, hasAnchor }) => pos === 0 && node.type.name === 'heading' ? 'Title' : hasAnchor && node.type.name === 'paragraph' ? 'Write, or press / for blocks' : '' }),
      Inline(hooks)
    ],
    editorProps: {
      attributes: { spellcheck: 'true', 'aria-label': 'Note' },
      handleKeyDown: (v, e) => hooks.keydown(e),
      handleDrop: (v, e) => { const p = pictures(e.dataTransfer); if (!p.length) return false; e.preventDefault(); addImages(p); return true },
      handlePaste: (v, e) => {
        setTimeout(localize)
        const p = pictures(e.clipboardData), text = e.clipboardData?.getData('text/plain') || ''
        if (p.length && !text) { addImages(p); return true }
        if (!text || v.state.selection.$from.parent.type.spec.code) return false
        if (e.clipboardData.getData('text/html') || !looksLikeMarkdown(text)) return false
        return editor.commands.insertContent(text, { contentType: 'markdown' })
      }
    },
    onUpdate: () => hooks.change(),
    onSelectionUpdate: () => hooks.select(),
    onBlur: () => hooks.blur()
  })

  return {
    editor, addImages,
    // Load a note with fresh undo history, so Ctrl+Z never brings back a different note.
    load(md, blank) {
      if (blank) editor.commands.setContent({ type: 'doc', content: [{ type: 'heading', attrs: { level: 1 } }] }, { emitUpdate: false })
      else editor.commands.setContent(md, { contentType: 'markdown', emitUpdate: false })
      const s = editor.state
      editor.view.updateState(EditorState.create({ doc: s.doc, plugins: s.plugins, selection: TextSelection.atStart(s.doc) }))
    },
    markdown: () => tidy(editor.getMarkdown())
  }
}
