import {
  ScanState,
  ScannedLine,
  cleanState,
  noScan,
  scanLine
} from './scanLine'
import { LintConfig } from '../types'
import { checkIsDataLine, getDataSectionsDetail } from './getDataSectionsDetail'

/** Tracks lines touching a macro call, including calls continued across lines. */
export class MacroCallLines {
  private depth = 0
  private pending = false
  private macroComment = false
  // An asterisk can be either value text or a SAS comment. If its apparent
  // closing parenthesis is ambiguous, keep the rest of the file unchanged.
  private ambiguous = false

  touches(
    scanned: ScannedLine,
    start: ScanState,
    isData: boolean,
    protectClosingLiteral = true
  ): boolean {
    if (isData) return false
    if (this.ambiguous) return true
    const code = scanned.code
    if (this.depth && /^\s*\*(?!\/)/.test(code)) {
      this.ambiguous = true
      return true
    }
    // A macro comment between the name and its opening parenthesis must not
    // consume the pending name, even when it continues over several lines.
    if (this.pending && (this.macroComment || /^\s*%\*/.test(code))) {
      const comment = this.macroComment
        ? code
        : code.slice(code.indexOf('%*') + 2)
      const end = comment.indexOf(';')
      this.macroComment = end < 0
      if (end < 0 || !comment.slice(end + 1).trim()) return true
      // A same-line continuation is conservatively preserved without claiming
      // to recognise its argument boundary.
      this.ambiguous = true
      return true
    }
    // Masking functions and literals are blanked by scanLine; they can carry
    // meaningful whitespace even when no ordinary call is visible in `code`.
    let touched =
      this.depth > 0 ||
      start.maskedDepth > 0 ||
      scanned.endState.maskedDepth > 0 ||
      (!!start.quote && (protectClosingLiteral || !!scanned.endState.quote)) ||
      !!scanned.endState.quote
    let at = 0
    if (this.pending && code.trim()) {
      const open = /^\s*\(/.exec(code)
      if (open) {
        touched = true
        this.depth = 1
        at = open[0].length
      }
      this.pending = false
    }
    for (; at < code.length; at++) {
      if (this.macroComment) {
        if (code[at] === ';') this.macroComment = false
        continue
      }
      if (code[at] === '%' && code[at + 1] === '*') {
        this.macroComment = true
        at++
        continue
      }
      if (!this.depth && code[at] === '%') {
        const name =
          /^%(?:[a-z_][\w]*|&+[a-z_][\w]*\.?)(?:&+[a-z_][\w]*\.?|[\w.])*/i.exec(
            code.slice(at)
          )
        if (name) {
          // %if is a macro statement, not an invocation; its expression may
          // begin with a parenthesis without becoming argument text.
          if (/^%if$/i.test(name[0])) {
            at += name[0].length - 1
            continue
          }
          const rest = code.slice(at + name[0].length)
          const open = /^\s*\(/.exec(rest)
          if (open) {
            touched = true
            this.depth = 1
            at += name[0].length + open[0].length - 1
          } else if (!rest.trim() || /^\s*%\*/.test(rest)) {
            this.pending = true
            touched = true
            if (/^\s*%\*[^;]*;\s*\(/.test(rest)) {
              this.ambiguous = true
              return true
            }
          }
          continue
        }
      }
      if (this.depth && code[at] === '(') this.depth++
      else if (this.depth && code[at] === ')') this.depth--
    }
    return touched
  }
}

/** Mark physical lines conservatively before any line-oriented formatting pass. */
export const protectedMacroLines = (
  text: string,
  lines: string[],
  config: LintConfig,
  protectClosingLiteral = true
): boolean[] => {
  const data = getDataSectionsDetail(text, config)
  const calls = new MacroCallLines()
  let state = cleanState()
  return lines.map((line, index) => {
    const isData = checkIsDataLine(data, index)
    const scanned = isData ? noScan() : scanLine(line, state)
    const protectedLine =
      calls.touches(scanned, state, isData, protectClosingLiteral) || isData
    state = scanned.endState
    return protectedLine
  })
}
