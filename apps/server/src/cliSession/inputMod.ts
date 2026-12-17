/**
 * The Claude Code plugin that gives a CLI session's prompt undo, selection, copy and cut, and renames
 * the session when its thread is renamed. The server
 * writes it to disk for the CLI to load, because the CLI cannot read inside a packaged server.
 * `CLI_PROMPT_KEYS` in the web app sends the function keys it listens for.
 */
export const INPUT_MOD_SOURCE = String.raw`import type { EngineInterface, Register } from 'claude-code'

type Box = { text: string; cursor: number }
type Move = 'left' | 'right' | 'up' | 'down' | 'wordLeft' | 'wordRight' | 'lineStart' | 'lineEnd' | 'start' | 'end'
type Command = Move | 'undo' | 'redo' | 'copy' | 'cut'

/** Ctrl+Shift+F5 to F12, then the same with Alt. L2-code sends these; Claude Code binds none, so a missed one does nothing. */
const COMMANDS: Readonly<Record<string, Command>> = {
  f5: 'undo', f6: 'redo', f7: 'left', f8: 'right', f9: 'up', f10: 'down', f11: 'copy', f12: 'cut',
}
const ALT_COMMANDS: Readonly<Record<string, Command>> = {
  f7: 'wordLeft', f8: 'wordRight', f9: 'start', f10: 'end', f11: 'lineStart', f12: 'lineEnd',
}
const UNDO_LIMIT = 500
const TYPING_PAUSE_MS = 1000
const WORD = /[\p{L}\p{N}\p{M}_]/u

let undo: Box[] = []
let redo: Box[] = []
let anchor: number | undefined
/** The draft the selection was made in: any other draft means the box changed without an edit. */
let anchored = ''
let typed: { end: number; at: number } | undefined

const graphemes = new Intl.Segmenter()

function remember(box: Box) {
  undo.push(box)
  if (undo.length > UNDO_LIMIT) undo.shift()
  redo = []
}

function selectionIn({ text, cursor }: Box): { start: number; end: number } | undefined {
  if (anchor === undefined || anchor === cursor || text !== anchored) return undefined
  return { start: Math.min(anchor, cursor), end: Math.max(anchor, cursor) }
}

function moved({ text, cursor }: Box, to: Move): number {
  const start = cursor === 0 ? 0 : text.lastIndexOf('\n', cursor - 1) + 1
  const newline = text.indexOf('\n', cursor)
  const end = newline < 0 ? text.length : newline
  switch (to) {
    case 'left': {
      if (cursor === start) return Math.max(0, cursor - 1)
      let last = start
      for (const { index } of graphemes.segment(text.slice(start, cursor))) last = start + index
      return last
    }
    case 'right': {
      if (cursor === end) return Math.min(text.length, cursor + 1)
      for (const { segment } of graphemes.segment(text.slice(cursor, end))) return cursor + segment.length
      return cursor
    }
    case 'wordLeft': {
      let at = cursor
      while (at > 0 && !WORD.test(text[at - 1]!)) at--
      while (at > 0 && WORD.test(text[at - 1]!)) at--
      return at
    }
    case 'wordRight': {
      let at = cursor
      while (at < text.length && !WORD.test(text[at]!)) at++
      while (at < text.length && WORD.test(text[at]!)) at++
      return at
    }
    // The column counts characters, so a line the box wraps on screen moves as one line.
    case 'up': {
      if (start === 0) return 0
      const previous = start < 2 ? 0 : text.lastIndexOf('\n', start - 2) + 1
      return Math.min(previous + cursor - start, start - 1)
    }
    case 'down': {
      if (newline < 0) return text.length
      const following = text.indexOf('\n', end + 1)
      return Math.min(end + 1 + cursor - start, following < 0 ? text.length : following)
    }
    case 'lineStart': return start
    case 'lineEnd': return end
    case 'start': return 0
    case 'end': return text.length
  }
}

async function removeSelection($: EngineInterface, box: Box, { start, end }: { start: number; end: number }) {
  remember(box)
  anchor = undefined
  typed = undefined
  await $.prompt.fill({ text: box.text.slice(0, start) + box.text.slice(end), cursor: start })
}

async function run($: EngineInterface, command: Command) {
  const box = await $.prompt.read()
  const selection = selectionIn(box)
  if (command === 'copy' || command === 'cut') {
    if (!selection) return
    const { isCopied } = await $.ui.copy({ text: box.text.slice(selection.start, selection.end) })
    if (isCopied && command === 'cut') await removeSelection($, box, selection)
    return
  }
  typed = undefined
  if (command === 'undo' || command === 'redo') {
    const [from, to] = command === 'undo' ? [undo, redo] : [redo, undo]
    anchor = undefined
    const target = from.pop()
    if (!target) return
    to.push(box)
    await $.prompt.fill(target)
    return
  }
  if (anchor === undefined || box.text !== anchored) anchor = box.cursor
  anchored = box.text
  const cursor = moved(box, command)
  await $.prompt.fill({
    text: box.text,
    cursor,
    decorations: cursor === anchor ? [] : [{ start: Math.min(anchor, cursor), end: Math.max(anchor, cursor), backgroundColor: 'warning' }],
  })
}

export const register: Register = (on) => {
  // One matcher per key: a key no hook names reaches the box without waiting for this module.
  for (const [commands, meta] of [[COMMANDS, undefined], [ALT_COMMANDS, true]] as const) {
    for (const [key, command] of Object.entries(commands)) {
      on('ui.key', { component: 'Prompt', key }, async ($, e, next) => {
        if (!e.ctrl || !e.shift || e.meta !== meta) return next(e)
        await run($, command)
        return {}
      })
    }
  }

  // At either end of the draft the editor has nothing to delete or no room to move, so it
  // raises no prompt.edit event and the selection has to be handled on the key itself.
  for (const key of ['backspace', 'delete', 'left', 'right', 'up', 'down', 'home', 'end'] as const) {
    on('ui.key', { component: 'Prompt', key }, async ($, e, next) => {
      if (anchor === undefined) return next(e)
      const box = await $.prompt.read()
      const selection = selectionIn(box)
      if (!selection) { anchor = undefined; return next(e) }
      if (key === 'backspace' || key === 'delete') {
        await removeSelection($, box, selection)
        return {}
      }
      anchor = undefined
      const collapses = (key === 'left' || key === 'right') && !e.ctrl && !e.meta && !e.shift
      const cursor = !collapses ? box.cursor : key === 'left' ? selection.start : selection.end
      await $.prompt.fill({ text: box.text, cursor, decorations: [] })
      return collapses ? {} : next(e)
    })
  }

  on('prompt.edit', ($, e, next) => {
    const box = { text: e.text, cursor: e.cursor }
    const selection = selectionIn(box)
    anchor = undefined
    if (e.start === e.end && e.inputText === '') { typed = undefined; return next(e) }
    if (selection) {
      typed = undefined
      remember(box)
      return {
        text: e.text.slice(0, selection.start) + e.inputText + e.text.slice(selection.end),
        cursor: selection.start + e.inputText.length,
      }
    }
    const now = Date.now()
    const continues = typed !== undefined && e.start === e.end && e.start === typed.end &&
      now - typed.at < TYPING_PAUSE_MS && !/^\s/.test(e.inputText)
    if (continues) redo = []
    else remember(box)
    typed = e.start === e.end ? { end: e.start + e.inputText.length, at: now } : undefined
    return next(e)
  })

  // Claude queues the command until it is idle, so this must not wait for it.
  on('ui.key', { component: 'Prompt', key: 'f5' }, async ($, e, next) => {
    if (!e.ctrl || !e.shift || !e.meta) return next(e)
    const file = await $.env.get('L2CODE_CLI_NAME_FILE')
    if (file === undefined) return {}
    const name = (await $.fs.read(file)).trim()
    void $.command.run({ command: 'rename', args: name }).catch(() => {})
    return {}
  })

  on('prompt.submit', ($, e, next) => {
    undo = []; redo = []; anchor = undefined; typed = undefined
    return next(e)
  })
}
`;
