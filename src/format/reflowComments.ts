import { protectedMacroLines } from '../utils/macroCallLines'
import { LintConfig } from '../types'
import { LineEndings } from '../types/LineEndings'
import {
  checkIsDataLine,
  getDataSectionsDetail
} from '../utils/getDataSectionsDetail'
import { getHeaderLinesCount } from '../utils/getHeaderLinesCount'
import { startsDirective } from '../utils/parseLintOverride'
import { cleanState, scanLine } from '../utils/scanLine'
import { indentationMultipleOf } from './longLines'
import { splitWithTerminators } from './rewrapText'

/**
 * A line of a block comment, split into the parts a reflow moves around.
 *
 * `lead` is everything before the text - the line's indentation, plus the
 * opening marker on the line that carries it. `trail` is everything after the
 * text - the whitespace before a closing marker, the marker, and whatever
 * follows it. `lead + content + trail` is the line as written, so a paragraph
 * the pass does not reflow keeps its bytes.
 */
interface CommentLine {
  raw: string
  lead: string
  content: string
  trail: string
  /** The width of the line's leading whitespace. */
  indent: number
}

/**
 * What begins a new paragraph: any Doxygen tag - so `@param y` never joins the
 * `@param x` above it - an HTML heading, a list marker, a table row and a macro
 * trigger.
 *
 * A run of spaces is not in this list: two spaces after a full stop is ordinary
 * prose, and treating it as structure would leave every sentence-spaced
 * paragraph wrapped one line at a time. A reflow therefore normalises the runs
 * inside the paragraph it rewrites.
 */
const startsParagraph = /^(?:@|<|[-*+]\s|\d+[.)]\s|\||#|%|`)/i

/**
 * What is not prose at all, and so is never reflowed even when it is a
 * paragraph of its own: an `@li` entry - whose continuation line would end the
 * list the header readers parse - a `@sasjslint` object, a heading, a list
 * item, a table row, and a macro trigger.
 */
const lineOriented = /^(?:@li\b|@sasjslint\b|<|[-*+]\s|\d+[.)]\s|\||#|%|`)/i

/** A tag whose body is code rather than prose. */
const codeTag = /@(?:example|code|verbatim)\b/i

/** Any other tag, which is where a code body ends. */
const otherTag = /^\s*@(?!example|code|verbatim)\w/i

/** The heading whose `@li` entries other rules read and rewrite. */
const macrosHeading = /<h4>\s*SAS Macros\s*<\/h4>/i

/** The width of a line's leading whitespace. */
const indentOf = (text: string): number => /^\s*/.exec(text)![0].length

/**
 * The lines a `@sasjslint` override occupies.
 *
 * `getLintOverride` reads a *balanced* JSON object starting at the tag, so the
 * object is allowed to span lines. Those lines are the override's data and are
 * emitted verbatim: a wrap inside a string value would leave an object the
 * reader can no longer parse, and the file would silently lose its overrides.
 *
 * @param read - the block's lines, in order
 * @returns the indices to emit untouched
 */
const directiveLineIndices = (read: CommentLine[]): Set<number> => {
  const reserved = new Set<number>()

  read.forEach((line, start) => {
    // The reader's own predicate: a prose line that merely mentions the tag must
    // not open a scan, or every line between it and the real directive is emitted
    // verbatim and the prose it holds is never wrapped.
    if (reserved.has(start) || !startsDirective(line.content)) return

    let depth = 0
    let opened = false
    let inString = false
    let escaped = false
    let closed = false
    let end = start

    for (let index = start; index < read.length && !closed; index++) {
      for (const char of read[index].content) {
        if (inString) {
          if (escaped) escaped = false
          else if (char === '\\') escaped = true
          else if (char === '"') inString = false
          continue
        }

        if (char === '"') inString = true
        else if (char === '{') {
          depth++
          opened = true
        } else if (char === '}' && opened && --depth === 0) {
          end = index
          closed = true
          break
        }
      }
    }

    // An object that never closes inside the block is one the reader cannot see
    // either, but its lines are still the author's data: reserving only the tag
    // line would reflow the rest of it as prose, and a wrap inside a string value
    // changes what the object says.
    const last = closed ? end : read.length - 1

    for (let index = start; index <= last; index++) reserved.add(index)
  })

  return reserved
}
/**
 * Wraps one paragraph's words into lines that fit, or returns `null` when a
 * word is longer than the room its line has - there is no break inside a word,
 * so the paragraph is left as the author wrote it.
 */
const wrapWords = (
  content: string,
  limit: number,
  lead: string,
  continuationIndent: string,
  trail: string
): string[] | null => {
  const words = content.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let line = lead
  let empty = true

  for (const word of words) {
    const candidate = empty ? lead + word : line + ' ' + word

    if (empty || candidate.length <= limit) {
      line = candidate
      empty = false
      continue
    }

    lines.push(line)
    line = continuationIndent + word
  }

  lines.push(line)

  // The closing marker rides on the last line, so that line has `trail.length`
  // fewer characters to spend: pull words down until the marker fits, and give
  // up when the last line is a single word that cannot move.
  while (lines[lines.length - 1].length + trail.length > limit) {
    const last = lines[lines.length - 1]
    const cut = last.lastIndexOf(' ')

    if (cut < 1 || !last.slice(0, cut).trim()) return null

    lines[lines.length - 1] = last.slice(0, cut)
    lines.push(continuationIndent + last.slice(cut + 1))
  }

  lines[lines.length - 1] += trail

  return lines.every((wrapped) => wrapped.length <= limit) ? lines : null
}

/** The line indices a block comment covers. */
interface Block {
  open: number
  close: number
}

/**
 * Collects the block comments of a file that occupy whole lines, so that a
 * comment sharing a line with code - which a reflow would have to move the code
 * around - is left alone.
 *
 * A block opens on a line with nothing but whitespace before its marker, closes
 * on a line with nothing but whitespace after the closing marker, and covers no
 * line that carries code. Text inside a `datalines` record is data rather than
 * SAS, so a marker there is data and never opens a block.
 *
 * @param {string[]} lines - the file's lines.
 * @param {LintConfig} configuration - the configuration in force.
 * @returns {Block[]} the blocks a reflow may edit.
 */
const collectBlocks = (lines: string[], configuration: LintConfig): Block[] => {
  const blocks: Block[] = []
  const dataSections = getDataSectionsDetail(lines.join('\n'), configuration)
  let state = cleanState()
  let index = 0

  while (index < lines.length) {
    // A data record is data, so it is not scanned and it closes whatever the
    // line before it left open: a comment marker inside a record would
    // otherwise hide every comment block below it.
    if (checkIsDataLine(dataSections, index)) {
      state = cleanState()
      index++
      continue
    }

    const scanned = scanLine(lines[index], state)
    state = scanned.endState

    const span = scanned.comments[0]
    const opensHere =
      !!span &&
      scanned.comments.length === 1 &&
      lines[index].slice(0, span.start).trim() === ''

    if (!opensHere) {
      index++
      continue
    }

    if (span.end < lines[index].length) {
      if (lines[index].slice(span.end + 2).trim() === '') {
        blocks.push({ open: index, close: index })
      }
      index++
      continue
    }

    // The comment continues: walk forward to the line carrying its closer. A
    // block that runs to the end of the file has no closer to re-emit, and one
    // that covers a line of code cannot be edited without moving that code, so
    // both are left to their author.
    let close = index
    let closed = false
    let usable = true

    while (usable && !closed && close < lines.length - 1) {
      close++

      if (checkIsDataLine(dataSections, close)) {
        usable = false
        break
      }

      const next = scanLine(lines[close], state)
      state = next.endState

      if (next.code.trim() !== '') {
        usable = false
        break
      }

      const closing = next.comments[0]
      if (closing && closing.end < lines[close].length) {
        closed = true
        usable = lines[close].slice(closing.end + 2).trim() === ''
      }
    }

    if (usable && closed) blocks.push({ open: index, close })

    index = close + 1
  }

  return blocks
}

/**
 * Splits a block into its lines, and works out the indentation its continuation
 * lines use - which is where a reflow puts the text it does not fit on the
 * first line.
 *
 * The opener is a special case in both directions: it carries the marker, so
 * its text starts after `/* `, and a comment written as `/* text` on one line
 * with its body indented below it is one paragraph, not two.
 */
const readBlock = (
  lines: string[],
  block: Block,
  multiple: number
): {
  read: CommentLine[]
  contentIndent: string
  contentIndentWidth: number
} => {
  const openLine = lines[block.open]
  const marker = openLine.indexOf('/*')
  // `/**` is one marker, so the second asterisk belongs to the lead.
  const afterMarker = marker + 2 + (openLine[marker + 2] === '*' ? 1 : 0)
  const openRest = openLine.slice(afterMarker)
  const openLead = afterMarker + indentOf(openRest)
  const closer = block.open === block.close ? openLine.indexOf('*/') : -1
  const openBody = openLine.slice(openLead, closer > -1 ? closer : undefined)
  const openContent = openBody.trimEnd()

  const read: CommentLine[] = [
    {
      raw: openLine,
      lead: openLine.slice(0, openLead),
      content: openContent,
      trail:
        openBody.slice(openContent.length) +
        (closer > -1 ? openLine.slice(closer) : ''),
      indent: indentOf(openLine)
    }
  ]

  const body: {
    line: string
    whitespace: string
    text: string
    close: number
    indent: number
  }[] = []

  for (let index = block.open + 1; index <= block.close; index++) {
    const line = lines[index]
    const whitespace = /^\s*/.exec(line)![0]
    const close = index === block.close ? line.indexOf('*/') : -1
    body.push({
      line,
      whitespace,
      text: line.slice(whitespace.length, close > -1 ? close : undefined),
      close,
      indent: whitespace.length
    })
  }

  // Whether a block decorates its body with `*` is a property of the block, not
  // of a line. A header written as `/**` ... `    * prose` repeats the marker on
  // every line and the marker is decoration; a `* item` at the margin of an
  // ordinary `/*` comment is a bullet, where the `*` is the list marker and has
  // to reach the content. The test is a marker past the block's own indentation
  // followed by a space, which also keeps `**bold**` and `*emphasis*` as
  // content: neither has a space after the first asterisk.
  const firstBody = body.find((entry) => entry.text.trim() !== '')
  const decorated =
    firstBody !== undefined &&
    firstBody.indent > 0 &&
    /^\*[ \t]/.test(firstBody.text)

  for (const entry of body) {
    const marker = decorated ? /^\*(?:[ \t]+|$)/.exec(entry.text) : null
    const marked = marker ? marker[0] : ''
    const content = entry.text.slice(marked.length).trimEnd()
    read.push({
      raw: entry.line,
      lead: entry.whitespace + marked,
      content,
      trail:
        entry.text.slice(marked.length + content.length) +
        (entry.close > -1 ? entry.line.slice(entry.close) : ''),
      indent: entry.indent
    })
  }

  const below = read[1]
  // The lead a continuation takes: the below line's, marker included, so a
  // reflowed paragraph keeps its `*` decoration. With no body line to copy, the
  // marker is the one the opener used.
  const contentIndent =
    below !== undefined && below.content !== ''
      ? below.lead
      : ' '.repeat(
          indentOf(openLine) + (multiple - (indentOf(openLine) % multiple))
        )
  // The width the opener's paragraph is matched against is the body's
  // indentation, not its lead: a line continues the opener when the whitespace
  // before its marker is the same width.
  const contentIndentWidth =
    below !== undefined && below.content !== ''
      ? below.indent
      : contentIndent.length

  return { read, contentIndent, contentIndentWidth }
}

/**
 * Reflows the prose inside a file's block comments so that no line exceeds the
 * limit that applies to it, and leaves every other line byte-identical.
 *
 * A paragraph is a run of comment lines at one indentation that carry prose. It
 * breaks at a blank line and before anything line-oriented: an `@li` entry, a
 * `@sasjslint` tag, an HTML heading, a list marker, a table row or a macro
 * trigger. Wrapping one of those - or wrapping one line of a paragraph without
 * reflowing the rest - is what leaves a header ragged. A `@brief` or `@param`
 * line is prose, so it carries the lines that follow it.
 *
 * A block is reflowed section by section: the data-bearing parts are emitted
 * verbatim where they sit, and the prose around them is wrapped. That covers the
 * `<h4> SAS Macros </h4>` list, whose entries other rules read and rewrite, an
 * `@example` / `@code` / `@verbatim` body, and a `@sasjslint` object, which may
 * span lines. A block that shares a line with code, or that sits inside a
 * `datalines` record, is left alone in full.
 *
 * A paragraph is reflowed only when every line of the result fits, so the pass
 * never raises the diagnostic count: a word longer than the limit - a URL,
 * usually - leaves its paragraph as the author wrote it.
 *
 * @param {string} text - the text to reflow.
 * @param {LintConfig} configuration - the configuration in force, header
 *   override included.
 * @returns {string} the reflowed text.
 */
export const reflowComments = (
  text: string,
  configuration: LintConfig
): string => {
  if (!text) return text

  if (
    !configuration.lineLintRules.some((rule) => rule.name === 'maxLineLength')
  )
    return text

  const entries = splitWithTerminators(text)
  const lines = entries.map((entry) => entry.line)
  const protectedLines = protectedMacroLines(text, lines, configuration)
  const headerLinesCount = getHeaderLinesCount(text, configuration)
  const multiple = indentationMultipleOf(configuration)
  const headerLimit = Math.max(
    configuration.maxLineLength,
    configuration.maxHeaderLineLength
  )
  const defaultEnding =
    configuration.lineEndings === LineEndings.CRLF ? '\r\n' : '\n'
  const output: string[] = []
  let cursor = 0

  const emitTo = (index: number) => {
    while (cursor < index && cursor < lines.length) {
      output.push(lines[cursor] + entries[cursor].ending)
      cursor++
    }
  }

  for (const block of collectBlocks(lines, configuration)) {
    if (protectedLines.slice(block.open, block.close + 1).some(Boolean))
      continue
    const { read, contentIndent, contentIndentWidth } = readBlock(
      lines,
      block,
      multiple
    )
    const limit =
      block.open < headerLinesCount ? headerLimit : configuration.maxLineLength

    // Each section is emitted verbatim where it sits, and the prose around it is
    // wrapped: the macros list's `@li` entries are parsed and rewritten by other
    // rules, and a continuation line would end the list a reader sees, but a
    // `@brief` or `@param` paragraph above them is prose like any other.

    emitTo(block.open)

    const emitted: string[] = []
    let paragraph: CommentLine[] = []
    let paragraphIndent = -1
    let paragraphLead = ''

    const flush = () => {
      if (!paragraph.length) return

      const last = paragraph[paragraph.length - 1]
      const overlong =
        !lineOriented.test(paragraph[0].content) &&
        paragraph.some(
          (line) =>
            line.lead.length + line.content.length + line.trail.length > limit
        )
      const content = paragraph.map((line) => line.content).join(' ')
      const wrapped = overlong
        ? wrapWords(
            content,
            limit,
            paragraph[0].lead,
            paragraphLead,
            last.trail
          )
        : null

      if (wrapped) emitted.push(...wrapped)
      else emitted.push(...paragraph.map((line) => line.raw))

      paragraph = []
      paragraphIndent = -1
      paragraphLead = ''
    }

    let inMacrosSection = false
    let inCodeSection = false
    const directiveLines = directiveLineIndices(read)

    read.forEach((line, index) => {
      // The heading and the `@li` run under it are another rule's data: keep them
      // exactly as they arrived. The section ends at the next tag or heading.
      if (inMacrosSection) {
        const endsSection =
          line.content !== '' &&
          startsParagraph.test(line.content) &&
          !/^@li\b/i.test(line.content)

        if (!endsSection) {
          flush()
          emitted.push(line.raw)
          return
        }

        inMacrosSection = false
      }

      // A `@example` / `@code` / `@verbatim` body is data, not prose: this pass
      // does not reflow it, and hands it on as it arrived. Earlier passes in the
      // same run have already laid it out - `headerLayout` gives it the header's
      // unit indent - so "as it arrived" is not "as the author wrote it", and the
      // printer is what removed the indentation the author did write.
      if (inCodeSection) {
        if (line.content !== '' && otherTag.test(line.content))
          inCodeSection = false
        else {
          flush()
          emitted.push(line.raw)
          return
        }
      }

      if (codeTag.test(line.content)) {
        flush()
        emitted.push(line.raw)
        inCodeSection = true
        return
      }

      if (macrosHeading.test(line.content)) {
        flush()
        emitted.push(line.raw)
        inMacrosSection = true
        return
      }

      // The directive and the object it introduces belong to `adjustLineLength`
      // and to the reader that parses them; they are emitted exactly as they
      // arrived, however many lines the object spans.
      if (directiveLines.has(index)) {
        flush()
        emitted.push(line.raw)
        return
      }

      if (line.content === '') {
        flush()
        emitted.push(line.raw)
        return
      }

      if (paragraph.length) {
        const continues =
          index > 0 &&
          line.indent === paragraphIndent &&
          !startsParagraph.test(line.content)

        if (!continues) flush()
      }

      if (!paragraph.length) {
        paragraphIndent = index === 0 ? contentIndentWidth : line.indent
        paragraphLead = index === 0 ? contentIndent : line.lead
      }

      paragraph.push(line)
    })

    flush()

    // Lines inserted inside the block take the block's own final terminator, so
    // a CRLF file keeps CRLF even with `lineEndings` off.
    const blockEnding = entries[block.close].ending || defaultEnding

    emitted.forEach((line, index) => {
      const ending =
        index === emitted.length - 1 ? entries[block.close].ending : blockEnding
      output.push(line + ending)
    })

    cursor = block.close + 1
  }

  emitTo(lines.length)

  const result = output.join('')

  return result === text ? text : result
}
