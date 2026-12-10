import { lintText } from './lintText'
import { LintConfig } from '../types'

const longLine = 'x'.repeat(120)

describe('lintText with a header override', () => {
  it('should apply the override to the whole file', async () => {
    const config = new LintConfig({ maxLineLength: 80 })

    const without = await lintText(
      `/**
  @file
**/
${longLine}`,
      config
    )

    const withOverride = await lintText(
      `/**
  @file
  @sasjslint {"maxLineLength": 200}
**/
${longLine}`,
      config
    )

    expect(
      without.some((d) => d.message.startsWith('Line exceeds maximum length'))
    ).toBe(true)
    expect(
      withOverride.some((d) =>
        d.message.startsWith('Line exceeds maximum length')
      )
    ).toBe(false)
  })

  it('should let a file opt out of a rule', async () => {
    const config = new LintConfig({})

    const text = (line: string) => `/**
  @file
${line}
**/
%mf_undeclared()`

    expect(
      (await lintText(text('  @brief x'), config)).some((d) =>
        /not declared/.test(d.message)
      )
    ).toBe(true)

    expect(
      (
        await lintText(
          text('  @sasjslint {"noUndeclaredMacros": false}'),
          config
        )
      ).some((d) => /not declared/.test(d.message))
    ).toBe(false)
  })

  it('should let a file override a project that uses the deprecated alias', async () => {
    const project = new LintConfig({ noTabIndentation: false })

    const text = `/**
  @file
  @sasjslint {"noTabs": true}
**/
\t%mf_trim()`

    expect(
      (await lintText(text, project)).some((d) =>
        /tab character/.test(d.message)
      )
    ).toBe(true)
  })

  it('should let a file enable a rule that is off by default', async () => {
    const config = new LintConfig({})

    const text = `/**
  @file
  @sasjslint {"noUnusedLibnames": true}
**/
libname outData "x";`

    expect(
      (await lintText(text, config)).some((d) => /never used/.test(d.message))
    ).toBe(true)
  })

  it('should let a file exempt its own librefs', async () => {
    const config = new LintConfig({ noUnusedLibnames: true })

    const text = `/**
  @file
  @sasjslint {"ignoredLibnames": ["outData"]}
**/
libname outData "x";`

    expect(
      (await lintText(text, config)).some((d) => /never used/.test(d.message))
    ).toBe(false)
  })

  it('should let a file ignore its own macros', async () => {
    const config = new LintConfig({})

    const text = `/**
  @file
  @sasjslint {"ignoredMacros": ["mf_internal"]}
**/
%webout(OBJ,x)
%mf_internal()`

    // The file adds `mf_internal`, and `webout` stays ignored because the
    // project json never restated the default.
    expect(
      (await lintText(text, config)).some((d) => /not declared/.test(d.message))
    ).toBe(false)
  })

  it('should let a file keep the targets of a dynamic call in its header', async () => {
    const text = `/**
  @file
  @sasjslint {"ignoredMacros": ["mymac_a", "mymac_b"]}

  <h4> SAS Macros </h4>
  @li mymac_a.sas
  @li mymac_b.sas
  @li mf_unused.sas
**/
%let rc=%&dispatch();`

    const unused = (await lintText(text, new LintConfig({})))
      .filter((d) => /but not used/.test(d.message))
      .map((d) => d.message)

    // The two names the file lists are kept; the entry it does not list is
    // still reported, which is the point of naming them rather than switching
    // noUnusedMacros off.
    expect(unused).toEqual([
      `Macro 'mf_unused' is declared in the <h4> SAS Macros </h4> section but not used in the file`
    ])
  })
})
