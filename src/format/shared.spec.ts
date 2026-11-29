import { LintConfig } from '../types'
import { processText } from './shared'

const config = (json: any) => new LintConfig(json)

const header = `/**
  @file
  @brief a file
**/
`

describe('processText', () => {
  it('reaches a fixed point, so formatting its own output changes nothing', () => {
    // One long literal with no space in it: no pass can shorten the line, so an
    // exception is written - which raises the limit the next run works to. The
    // passes run until the text stops changing, so both calls agree.
    const text =
      header +
      `
data _null_;
  x = "a-single-token-that-is-longer-than-the-limit-and-cannot-break";
run;
`
    const configuration = config({ maxLineLength: 40 })

    const once = processText(text, configuration)
    const twice = processText(once, configuration)

    expect(once).toContain('@sasjslint')
    expect(twice).toBe(once)
  })

  it('keeps a %let value intact through the whole pipeline', () => {
    const text =
      header +
      `
%let exp8=MPE_DERIVED:CALLER:VAR_LOGIC may not call a function that;
`
    const configuration = config({ maxLineLength: 40 })

    const once = processText(text, configuration)

    // Whatever the passes did, the value SAS reads is the value it read before.
    const value = once
      .split('\n')
      .join(' ')
      .replace(/%trim\(\s*\) /g, ' ')
      .match(/%let exp8=(.*?);/)![1]
      .replace(/\s+/g, ' ')
      .trim()

    expect(value).toBe(
      'MPE_DERIVED:CALLER:VAR_LOGIC may not call a function that'
    )
  })

  it('preserves masked argument text with private-use characters', () => {
    const text = '%foo(a=%nrstr(\ue000%mend;));'
    expect(processText(text, config({ hasDoxygenHeader: false }))).toBe(text)
  })

  it('skips protected file edits when every placeholder is present', () => {
    const characters = Array.from({ length: 0xf8ff - 0xe000 + 1 }, (_, i) =>
      String.fromCharCode(0xe000 + i)
    ).join('')
    const text = `%foo(a=%nrstr(${characters}%mend;));`
    const configuration = config({
      hasDoxygenHeader: false,
      maxLineLength: 0,
      noUnusedMacros: false,
      noUndeclaredMacros: false
    })
    expect(processText(text, configuration)).toBe(text)
  })

  it('does not apply a file fix that removes masked content', () => {
    const configuration = config({ hasDoxygenHeader: false })
    const mend = configuration.fileLintRules.find(
      (rule) => rule.name === 'hasMacroNameInMend'
    )!
    const original = mend.fix!
    mend.fix = (text) => text.replace(/\ue000+/g, '')
    try {
      const text = '%foo(a=%nrstr(%mend;));'
      expect(processText(text, configuration)).toBe(text)
    } finally {
      mend.fix = original
    }
  })

  it('leaves a file that already fits byte-identical', () => {
    const text = header + '\ndata _null_;\n  x = 1;\nrun;\n'
    const configuration = config({ maxLineLength: 80 })

    expect(processText(text, configuration)).toBe(text)
  })
})
