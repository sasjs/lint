import { lintText } from './lintText'
import { LintConfig } from '../types'
import { Severity } from '../types/Severity'

describe('lintText', () => {
  it('should identify trailing spaces', async () => {
    const text = `/**
      @file
    **/
    %put 'hello'; 
        %put 'world';  `
    const results = await lintText(text)

    expect(results.length).toEqual(2)
    expect(results[0]).toEqual({
      message: 'Line contains trailing spaces',
      lineNumber: 4,
      startColumnNumber: 18,
      endColumnNumber: 18,
      severity: Severity.Warning
    })
    expect(results[1]).toEqual({
      message: 'Line contains trailing spaces',
      lineNumber: 5,
      startColumnNumber: 22,
      endColumnNumber: 23,
      severity: Severity.Warning
    })
  })

  it('should identify encoded passwords', async () => {
    const text = `/**
      @file
    **/
    %put '{SAS001}';`
    const results = await lintText(text)

    expect(results.length).toEqual(1)
    expect(results[0]).toEqual({
      message: 'Line contains encoded password',
      lineNumber: 4,
      startColumnNumber: 11,
      endColumnNumber: 18,
      severity: Severity.Error
    })
  })

  it('should identify missing doxygen header', async () => {
    const text = `%put 'hello';`
    const results = await lintText(text)

    expect(results.length).toEqual(1)
    expect(results[0]).toEqual({
      message: 'File missing Doxygen header',
      lineNumber: 1,
      startColumnNumber: 1,
      endColumnNumber: 1,
      severity: Severity.Warning
    })
  })

  it('should return an empty list with an empty file', async () => {
    const text = `/**
      @file
    **/`
    const results = await lintText(text)

    expect(results.length).toEqual(0)
  })

  it('should lint with the given configuration instead of the file one', async () => {
    const configuration = new LintConfig({
      lineEndings: 'lf',
      noTrailingSpaces: false,
      hasDoxygenHeader: false,
      noEncodedPasswords: true
    })
    const text = `%put 'hello'; \n%put 'world';  \n`

    const results = await lintText(text, configuration)

    // The configuration turns off the rules the text would otherwise trip.
    expect(results.length).toEqual(0)
  })
})

describe('lintText - unmatched macro endings', () => {
  it('reports an unmatched %mend instead of throwing', async () => {
    const text = `/**
  @file mf_breakslint.sas
  @brief example code that causes sasjs lint to fail.

  @details Just forget the 'macro' keyword and begin instead by immediately
  calling the macro being declared.

**/

%mf_breakslint();

%mend mf_breakslint;`

    const results = await lintText(text, new LintConfig())

    expect(results).toContainEqual({
      message: '%mend statement is redundant',
      lineNumber: 12,
      startColumnNumber: 1,
      endColumnNumber: 19,
      severity: Severity.Warning
    })
  })

  it.each([
    ['bare ending', '%mend;', 1, 5],
    [
      'extra ending after a valid definition',
      '%macro okay();\n%mend okay;\n%mend extra;',
      3,
      11
    ]
  ])('reports a %s', async (_name, text, lineNumber, endColumnNumber) => {
    const results = await lintText(text, new LintConfig())

    expect(results).toContainEqual({
      message: '%mend statement is redundant',
      lineNumber,
      startColumnNumber: 1,
      endColumnNumber,
      severity: Severity.Warning
    })
  })

  it('still reports a real declaration with no name', async () => {
    const results = await lintText('%macro ();\n%mend;', new LintConfig())

    expect(results).toContainEqual({
      message: 'Macro definition missing name',
      lineNumber: 1,
      startColumnNumber: 1,
      endColumnNumber: 9,
      severity: Severity.Warning
    })
  })
})

describe('lintText - file endings that differ from the config', () => {
  // Regression: this threw from getColumnNumber instead of reporting, because
  // the readers split on the configured ending rather than on either one.
  it('should report rather than throw for an LF file under lineEndings crlf', async () => {
    const text = '/** @file @brief x **/\n%macro foo();\n%mend;'
    const configuration = new LintConfig({ lineEndings: 'crlf' })

    const results = await lintText(text, configuration)

    expect(results.some((d) => d.message.includes('missing macro name'))).toBe(
      true
    )
  })

  it('should report rather than throw for a CRLF file under lineEndings lf', async () => {
    const text =
      '/** @file @brief x **/\r\n%macro foo();\r\n%mend;\r\n/* trailing */'
    const configuration = new LintConfig({ lineEndings: 'lf' })

    const results = await lintText(text, configuration)

    expect(results.some((d) => d.message.includes('missing macro name'))).toBe(
      true
    )
  })
})
