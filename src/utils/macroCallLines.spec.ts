import { LintConfig } from '../types'
import { MacroCallLines, protectedMacroLines } from './macroCallLines'
import { cleanState, scanLine } from './scanLine'

const config = new LintConfig({ hasDoxygenHeader: false })

const protectedLines = (text: string, protectClosingLiteral = true) =>
  protectedMacroLines(text, text.split('\n'), config, protectClosingLiteral)

describe('macro call line protection', () => {
  it('tracks nested parentheses until the outer call closes', () => {
    const text = '%outer(\n  value=(one +\n    two)\n  more\n);\ndata x;'
    expect(protectedLines(text)).toEqual([true, true, true, true, true, false])
  })

  it('keeps a name pending through blank lines before its opening parenthesis', () => {
    const text = '%call\n  \n  (one\n  two);\ndata x;'
    expect(protectedLines(text)).toEqual([true, false, true, true, false])
  })

  it('keeps a name pending through a multiline macro comment before the call', () => {
    const text = '%call\n  %* comment\n  continues;\n  (one\n  two);\ndata x;'
    expect(protectedLines(text)).toEqual([true, true, true, true, true, false])
  })

  it('conservatively protects later lines when a comment ends with call syntax', () => {
    const text = '%call\n  %* comment\n  ; (one);\ndata x;'
    expect(protectedLines(text)).toEqual([true, true, true, true])
  })

  it('does not mistake other code before a parenthesis for a pending call', () => {
    const text = '%call\n  something (one);\ndata x;'
    expect(protectedLines(text)).toEqual([true, false, false])
  })

  it('leaves %if expressions unprotected but protects similarly named macro calls', () => {
    const text = '%if (1) %then %put yes;\n%iffy(\n  value\n);\ndata x;'
    expect(protectedLines(text)).toEqual([false, true, true, true, false])
  })

  it('protects continued literals according to the closing-line option', () => {
    const text = 'x="first\nsecond";\ndata x;'
    expect(protectedLines(text)).toEqual([true, true, false])
    expect(protectedLines(text, false)).toEqual([true, false, false])
  })

  it('preserves the rest of the file when an asterisk begins ambiguous argument text', () => {
    const text = '%call(\n  *maybe a comment);\ndata x;\nrun;'
    expect(protectedLines(text)).toEqual([true, true, true, true])
  })

  it('does not treat an embedded asterisk as an ambiguous comment', () => {
    const text = '%call(\n value * factor);\ndata x;'
    expect(protectedLines(text)).toEqual([true, true, false])
  })

  it('does not interpret data records as macro call syntax', () => {
    const text = 'data x;\ndatalines;\n%call(\n;\nrun;'
    expect(protectedLines(text)).toEqual([false, true, true, true, false])
  })

  it('reports data as untouched even if the previous call was ambiguous', () => {
    const calls = new MacroCallLines()
    const start = cleanState()
    calls.touches(scanLine('%call(', start), start, false)
    calls.touches(scanLine('* ambiguous', start), start, false)
    expect(calls.touches(scanLine('data', start), start, true)).toBe(false)
  })

  it('protects an opening call after whitespace and stops after it closes', () => {
    const text = '%call  (one);\ndata x;'
    expect(protectedLines(text)).toEqual([true, false])
  })

  it('treats a same-line macro comment before an opening parenthesis as ambiguous', () => {
    const text = '%call %* comment; (value);\ndata x;'
    expect(protectedLines(text)).toEqual([true, true])
  })

  it('does not confuse a later macro comment with the comment immediately after a name', () => {
    const text = '%call other %* comment; (value);\ndata x;'
    expect(protectedLines(text)).toEqual([false, false])
  })
})
