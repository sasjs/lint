import { LintConfig } from '../types'
import { applyLintOverride } from '../utils/parseLintOverride'
import { splitText } from '../utils/splitText'
import { protectedMacroLines } from '../utils/macroCallLines'
import { cleanState, noScan, scanLine } from '../utils/scanLine'
import {
  checkIsDataLine,
  getDataSectionsDetail
} from '../utils/getDataSectionsDetail'
import { adjustLineLength, lineEndingOf } from './adjustLineLength'
import { headerLayout } from './headerLayout'
import { reflowComments } from './reflowComments'
import { rewrapText } from './rewrapText'
import { splitTrailingComments } from './splitTrailingComments'

/**
 * How many times the passes run before the result is taken as final.
 *
 * A run is not idempotent on its own: `adjustLineLength` raises the file's own
 * `maxLineLength` when it writes an exception, so a second run works to a
 * higher limit and can wrap a line the first run declined. Running the passes
 * until the text stops changing makes the output a fixed point, which is what
 * "formatting twice changes nothing" means - and the bound stops a pair of
 * states that undo each other from looping.
 */
const maxPasses = 3

export const processText = (text: string, config: LintConfig) => {
  let current = text
  // A pass that writes an exception has raised the limit the next pass works
  // to, so the override is re-read from the text each time round.
  let effective = applyLintOverride(current, config)

  for (let pass = 0; pass < maxPasses; pass++) {
    const next = processOnce(current, effective)

    if (next === current) break

    current = next
    effective = applyLintOverride(current, config)
  }

  return current
}

const processOnce = (text: string, config: LintConfig): string => {
  // The header is laid out before the rules run, so a rule that reads the macro
  // list sees the canonical shape rather than whatever the author wrote: a starred
  // `@li` entry is not a declaration to those readers, and they append a second copy
  // of every macro the file uses. A header a rule writes later is laid out on the
  // next pass, which is why `processText` runs to a fixed point.
  const laid = headerLayout(text, config)
  const rewrapped = rewrapText(
    splitTrailingComments(processContent(config, laid), config),
    config
  )
  const processedText = adjustLineLength(
    reflowComments(rewrapped, config),
    config
  )
  const lines = splitText(processedText, config)
  const protectedLines = protectedMacroLines(processedText, lines, config)
  const trailingProtectedLines = protectedMacroLines(
    processedText,
    lines,
    config,
    false
  )
  const formattedLines = lines.map((line, index) => {
    if (!protectedLines[index]) return processLine(config, line)
    // A line closing a literal outside a call may have spaces after the close,
    // but indentation and tab fixes can still alter the literal itself.
    if (!trailingProtectedLines[index]) {
      const trim = config.lineLintRules.find(
        (rule) => rule.name === 'noTrailingSpaces'
      )
      return trim?.fix ? trim.fix(line, config) : line
    }
    return line
  })

  return formattedLines.join(lineEndingOf(config))
}

const processContent = (config: LintConfig, content: string): string => {
  let processedContent = content
  config.fileLintRules
    .filter((r) => !!r.fix)
    .forEach((rule) => {
      processedContent =
        rule.name === 'lowerCaseMacroNames' ||
        rule.name === 'hasMacroNameInMend' ||
        rule.name === 'hasMacroParentheses'
          ? fixOutsideMaskedArguments(processedContent, config, rule.fix!)
          : rule.fix!(processedContent, config)
    })

  return processedContent
}

/** Hide masked argument bytes from file rules, then restore them in order. */
const fixOutsideMaskedArguments = (
  text: string,
  config: LintConfig,
  fix: (text: string, config: LintConfig) => string
): string => {
  // A private-use character absent from the input cannot be mistaken for data.
  let marker = ''
  for (let code = 0xe000; code <= 0xf8ff; code++) {
    const candidate = String.fromCharCode(code)
    if (!text.includes(candidate)) {
      marker = candidate
      break
    }
  }
  if (!marker) return text

  const parts = text.split(/(\r\n|\n)/)
  const data = getDataSectionsDetail(text, config)
  const saved: string[] = []
  let state = cleanState()
  for (let index = 0; index < parts.length; index += 2) {
    const line = parts[index]
    const scanned = checkIsDataLine(data, index / 2)
      ? noScan()
      : scanLine(line, state)
    state = scanned.endState
    parts[index] = line
      .split('')
      .map((character, column) => {
        if (!scanned.masked[column]) return character
        saved.push(character)
        return marker
      })
      .join('')
  }

  const fixed = fix(parts.join(''), config)
  let index = 0
  const restored = fixed
    .split('')
    .map((character) => {
      if (character !== marker) return character
      return saved[index++] ?? ''
    })
    .join('')
  // A file rule must not remove or duplicate the opaque content.
  return index === saved.length ? restored : text
}

export const processLine = (config: LintConfig, line: string): string => {
  let processedLine = line
  config.lineLintRules
    .filter((r) => !!r.fix)
    .forEach((rule) => {
      processedLine = rule.fix!(processedLine, config)
    })

  return processedLine
}
