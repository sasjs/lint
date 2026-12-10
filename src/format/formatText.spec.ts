import { formatText } from './formatText'
import * as getLintConfigModule from '../utils/getLintConfig'
import { LintConfig } from '../types'
jest.mock('../utils/getLintConfig')

describe('formatText', () => {
  it('preserves masked macro text while fixing a real mend', async () => {
    const input = '%foo(a=%nrstr(%macro ABC; %mend;));\n%macro real();\n%mend;'
    const expected =
      '%foo(a=%nrstr(%macro ABC; %mend;));\n%macro real();\n%mend real;'
    const config = new LintConfig({ hasDoxygenHeader: false })
    const output = await formatText(input, config)
    expect(output).toBe(expected)
    expect(await formatText(output, config)).toBe(expected)
  })

  it('preserves masking calls inside a double-quoted literal', async () => {
    const input = '%let x="%nrstr(%macro ABC; %mend;)";\n%macro real();\n%mend;'
    const expected =
      '%let x="%nrstr(%macro ABC; %mend;)";\n%macro real();\n%mend real;'
    const config = new LintConfig({ hasDoxygenHeader: false })
    const output = await formatText(input, config)
    expect(output).toBe(expected)
    expect(await formatText(output, config)).toBe(expected)
  })

  it('preserves multiline masked content and fixes code after the call', async () => {
    const input =
      '%foo(a=%nrstr(%macro ABC;\n  %mend; %macro Fake;\n));\n%macro real();\n%mend;'
    const expected =
      '%foo(a=%nrstr(%macro ABC;\n  %mend; %macro Fake;\n));\n%macro real();\n%mend real;'
    const config = new LintConfig({ hasDoxygenHeader: false })
    const output = await formatText(input, config)
    expect(output).toBe(expected)
    expect(await formatText(output, config)).toBe(expected)
  })

  it('preserves masked tokens when real mend appears on the same line', async () => {
    const input = '%macro real(); %foo(a=%nrstr(%mend;)); %mend;'
    const expected = '%macro real(); %foo(a=%nrstr(%mend;)); %mend real;'
    const config = new LintConfig({ hasDoxygenHeader: false })
    const output = await formatText(input, config)
    expect(output).toBe(expected)
    expect(await formatText(output, config)).toBe(expected)
  })

  it('retains a header dependency used in a masked argument', async () => {
    const input =
      '/**\n * @file test.sas\n * <h4> SAS Macros </h4>\n * @li mf_existds.sas\n */\n%foo(a=%str(%mf_existds(work.x)));'
    const config = new LintConfig({ hasDoxygenHeader: false })
    const output = await formatText(input, config)
    expect(output).toContain('mf_existds.sas')
    expect(output).toContain('%foo(a=%str(%mf_existds(work.x)));')
    expect(await formatText(output, config)).toBe(output)
  })

  it('preserves a multiline indirect macro call with multiple ampersands', async () => {
    const text = '%&&macro.(\n  value=Paul Alexander Canals y Trocha\n);'
    const config = new LintConfig({
      maxLineLength: 30,
      hasDoxygenHeader: false,
      noUndeclaredMacros: false,
      noUnusedMacros: false
    })
    const output = await formatText(text, config)
    expect(output).toBe(text)
    expect(await formatText(output, config)).toBe(text)
  })
  it('preserves arguments following a masking call separated by a block comment', async () => {
    const text =
      '%outer(\n  value=%str /* note */ (a %) b),\n  other=Paul Alexander Canals y Trocha\n);\ndata x;   \nrun;'
    const expected =
      '%outer(\n  value=%str /* note */ (a %) b),\n  other=Paul Alexander Canals y Trocha\n);\ndata x;\nrun;'
    const config = new LintConfig({
      maxLineLength: 30,
      hasDoxygenHeader: false,
      noUndeclaredMacros: false,
      noUnusedMacros: false
    })
    const output = await formatText(text, config)
    expect(output).toBe(expected)
    expect(await formatText(output, config)).toBe(expected)
  })

  it('removes trailing spaces after a multiline literal outside a macro call', async () => {
    const text = 'data x;\n  value="first  \nsecond";   \nrun;'
    const expected = 'data x;\n  value="first  \nsecond";\nrun;'
    const config = new LintConfig({ hasDoxygenHeader: false })
    const output = await formatText(text, config)
    expect(output).toBe(expected)
    expect(await formatText(output, config)).toBe(expected)
  })

  it('preserves literal indentation and tabs while trimming after the closing quote', async () => {
    const text = 'data x;\n  value="first\n \tsecond";   \nrun;'
    const expected = 'data x;\n  value="first\n \tsecond";\nrun;'
    const config = new LintConfig({ hasDoxygenHeader: false })
    const output = await formatText(text, config)
    expect(output).toBe(expected)
    expect(await formatText(output, config)).toBe(expected)
    const disabled = new LintConfig({
      hasDoxygenHeader: false,
      noTrailingSpaces: false
    })
    expect(await formatText(text, disabled)).toBe(text)
  })

  it('ignores an apostrophe in a macro comment before a multiline call', async () => {
    const text =
      "%* author's comment;\n%outer(value=%str(%')\n  two three four five six seven eight  \n);\ndata x;   \nrun;"
    const expected =
      "%* author's comment;\n%outer(value=%str(%')\n  two three four five six seven eight  \n);\ndata x;\nrun;"
    const config = new LintConfig({
      maxLineLength: 30,
      hasDoxygenHeader: false,
      noUndeclaredMacros: false,
      noUnusedMacros: false
    })
    const output = await formatText(text, config)
    expect(output).toBe(expected)
    expect(await formatText(output, config)).toBe(expected)
  })
  it('preserves a masking function opened on the next line', async () => {
    const text =
      '%outer(\n  val=%str\n  (x %) y)\n  one two three four five six seven eight  \n);\ndata x;   \nrun;'
    const expected =
      '%outer(\n  val=%str\n  (x %) y)\n  one two three four five six seven eight  \n);\ndata x;\nrun;'
    const config = new LintConfig({
      maxLineLength: 30,
      hasDoxygenHeader: false,
      noUndeclaredMacros: false,
      noUnusedMacros: false
    })
    const output = await formatText(text, config)
    expect(output).toBe(expected)
    expect(await formatText(output, config)).toBe(expected)
  })

  it('protects the rest of the file while an ambiguous asterisk comment never ends', async () => {
    const text =
      '%outer(\n  * comment that never ends\n  set work.example (keep=first_name last_name age city country);'
    const config = new LintConfig({
      maxLineLength: 40,
      hasDoxygenHeader: false,
      noUndeclaredMacros: false,
      noUnusedMacros: false
    })
    const output = await formatText(text, config)
    expect(output).toBe(text)
    expect(await formatText(output, config)).toBe(text)
  })

  it('protects the rest of the file when the value reading closes later than the comment reading', async () => {
    // The `(` inside the potential comment opens a level on the value-text
    // reading only, so that reading still has the call open where the comment
    // reading has closed: protection must continue past the comment's close.
    const text =
      '%outer(\n  * note (oops;\n  x);\n  set work.example (keep=first_name last_name age city country);'
    const config = new LintConfig({
      maxLineLength: 40,
      hasDoxygenHeader: false,
      noUndeclaredMacros: false,
      noUnusedMacros: false
    })
    const output = await formatText(text, config)
    expect(output).toBe(text)
    expect(await formatText(output, config)).toBe(text)
  })

  it('wraps a completed put call before a macro comment without changing its argument', async () => {
    const text =
      '      %put %mf_loc(POF); %*location of PlatformObjectFramework tools;'
    const expected =
      '      %put %mf_loc(POF);\n        %*location of PlatformObjectFramework tools;'
    const config = new LintConfig({
      maxLineLength: 60,
      hasDoxygenHeader: false
    })
    const output = await formatText(text, config)
    expect(output).toBe(expected)
    expect(await formatText(output, config)).toBe(expected)
  })

  it('preserves inline data records through the complete formatting pipeline', async () => {
    const text =
      'data work.x;\n  datalines;\n  value with trailing spaces  \n\t%call(  \n;\nrun;   '
    const expected =
      'data work.x;\n  datalines;\n  value with trailing spaces  \n\t%call(  \n;\nrun;'
    const config = new LintConfig({ hasDoxygenHeader: false })
    const output = await formatText(text, config)
    expect(output).toBe(expected)
    expect(await formatText(output, config)).toBe(expected)
  })

  it('documents the terminator policy while the lineEndings rule is off', async () => {
    // With the rule off the splitter normalises CRLF to LF and drops bare CR,
    // merging the lines. Pin the current behaviour so changes are visible.
    const config = new LintConfig({ hasDoxygenHeader: false })
    const crlf = await formatText(
      'data work.x;\r\n  set work.a b;\r\nrun;\r\n',
      config
    )
    expect(crlf).toBe('data work.x;\n  set work.a b;\nrun;\n')
    const bare = await formatText('data work.x;\r  set work.a;\r', config)
    expect(bare).toBe('data work.x;  set work.a;')
  })

  it.each([30, 40])(
    'preserves an unquoted macro argument at maxLineLength %i',
    async (maxLineLength) => {
      const text = '%make_docs(doc_author=Paul Alexander Canals y Trocha);'
      const config = new LintConfig({
        maxLineLength,
        hasDoxygenHeader: false,
        noUndeclaredMacros: false,
        noUnusedMacros: false
      })
      const output = await formatText(text, config)

      expect(output).toBe(text)
      expect(await formatText(output, config)).toBe(output)
    }
  )

  it('preserves trailing whitespace inside multiline arguments with default rules', async () => {
    const text =
      '%outer(\n  value=Paul  Alexander  \n    Canals y Trocha\n);\ndata work.x;   \nrun;'
    const config = new LintConfig(getLintConfigModule.DefaultLintConfiguration)
    const output = await formatText(text, config)
    expect(output).toContain(
      '%outer(\n  value=Paul  Alexander  \n    Canals y Trocha\n);\ndata work.x;\nrun;'
    )
    expect(await formatText(output, config)).toBe(output)
  })

  it('keeps a pending call across an intervening macro comment', async () => {
    const text = '%foo\n%* hi ) ;\n(value=one two three four five six seven);'
    const config = new LintConfig({
      maxLineLength: 30,
      hasDoxygenHeader: false,
      noUndeclaredMacros: false,
      noUnusedMacros: false
    })
    const output = await formatText(text, config)
    expect(output).toContain(text)
    expect(await formatText(output, config)).toBe(output)
  })

  it('keeps a pending call when a macro comment follows its name', async () => {
    const text =
      '%foo %* comment ) ;\n(value=one two three four five six seven);'
    const config = new LintConfig({
      maxLineLength: 30,
      hasDoxygenHeader: false,
      noUndeclaredMacros: false,
      noUnusedMacros: false
    })
    const output = await formatText(text, config)
    expect(output).toContain(text)
    expect(await formatText(output, config)).toBe(output)
  })

  it('keeps a pending call after a same-line comment with a multiline body', async () => {
    const text =
      '%foo %* comment\n  more ) ;\n(value=one two three four five six seven);'
    const config = new LintConfig({
      maxLineLength: 30,
      hasDoxygenHeader: false,
      noUndeclaredMacros: false,
      noUnusedMacros: false
    })
    const output = await formatText(text, config)
    expect(output).toContain(text)
    expect(await formatText(output, config)).toBe(output)
  })

  it('preserves a same-line pending call interrupted by a block comment', async () => {
    const text =
      '%foo /* comment */\n(value=one two three four five six seven);'
    const config = new LintConfig({
      maxLineLength: 30,
      hasDoxygenHeader: false,
      noUndeclaredMacros: false,
      noUnusedMacros: false
    })
    const output = await formatText(text, config)
    expect(output).toContain(text)
    expect(await formatText(output, config)).toBe(output)
  })

  it('does not split a pending call on its opening line after a comment', async () => {
    const text = '%foo\n%* comment; (value=one two three four five six seven);'
    const config = new LintConfig({
      maxLineLength: 30,
      hasDoxygenHeader: false,
      noUndeclaredMacros: false,
      noUnusedMacros: false
    })
    const output = await formatText(text, config)
    expect(output).toContain(text)
    expect(await formatText(output, config)).toBe(output)
  })

  it('preserves multiline arguments after a same-line pending call and comment', async () => {
    const text = '%foo %* comment; (value=one\n  two  \n  three);'
    const config = new LintConfig({
      maxLineLength: 30,
      hasDoxygenHeader: false,
      noUndeclaredMacros: false,
      noUnusedMacros: false
    })
    const output = await formatText(text, config)
    expect(output).toContain(text)
    expect(await formatText(output, config)).toBe(output)
  })

  it('keeps potential asterisk comment parentheses from ending an argument early', async () => {
    const text =
      '%outer(\n  * possible comment ) ;\n  value=one two three four five six seven  \n);'
    const config = new LintConfig({
      maxLineLength: 30,
      hasDoxygenHeader: false,
      noUndeclaredMacros: false,
      noUnusedMacros: false
    })
    const output = await formatText(text, config)
    expect(output).toContain(text)
    expect(await formatText(output, config)).toBe(output)
  })

  it.each([
    '%&name.(\n  value=one  \n  two\n);',
    '%prefix&suffix.(\n  value=one\t \n  %inner(two  \n    three)\n);',
    '%outer(\n  value=%str(one  \n    two %) three)\n);',
    '%outer(\n  /* this comment is deliberately long enough to trigger reflow of a standalone comment in the middle of a macro invocation */\n  value=one\n);',
    '%foo\n%* comment )\n  more;\n(value=one two three four five six seven);'
  ])(
    'preserves argument bytes across the complete pipeline: %s',
    async (text) => {
      const config = new LintConfig({
        ...getLintConfigModule.DefaultLintConfiguration,
        maxLineLength: 30
      })
      const output = await formatText(text, config)
      expect(output).toContain(text)
      expect(await formatText(output, config)).toBe(output)
    }
  )

  it('does not split or reflow comments within macro argument text', async () => {
    const text =
      '%outer(\n  value=foo /* this comment is deliberately long enough to trigger the splitting and reflow passes under default formatting settings */\n  bar\n);'
    const config = new LintConfig(getLintConfigModule.DefaultLintConfiguration)
    const output = await formatText(text, config)
    expect(output).toContain(text)
    expect(await formatText(output, config)).toBe(output)
  })

  it('preserves whitespace on an existing multiline macro argument', async () => {
    const text = '%outer(\n  value=Paul  Alexander  \n    Canals y Trocha\n);'
    const config = new LintConfig({
      maxLineLength: 30,
      hasDoxygenHeader: false,
      noUndeclaredMacros: false,
      noUnusedMacros: false,
      noTrailingSpaces: false
    })
    expect(await formatText(text, config)).toBe(text)
  })

  it('should format the given text based on configured rules', async () => {
    jest
      .spyOn(getLintConfigModule, 'getLintConfig')
      .mockImplementationOnce(() =>
        Promise.resolve(
          new LintConfig(getLintConfigModule.DefaultLintConfiguration)
        )
      )
    const text = `%macro test;
  %put 'hello';\r\n%mend; `

    const expectedOutput = `/**
  @file
  @brief <Your brief here>

  <h4> SAS Macros </h4>

**/\n%macro test();
  %put 'hello';\n%mend test;`

    const output = await formatText(text)

    expect(output).toEqual(expectedOutput)
  })

  it('should use CRLF line endings when configured', async () => {
    jest
      .spyOn(getLintConfigModule, 'getLintConfig')
      .mockImplementationOnce(() =>
        Promise.resolve(
          new LintConfig({
            ...getLintConfigModule.DefaultLintConfiguration,
            lineEndings: 'crlf'
          })
        )
      )
    const text = `%macro test;\n  %put 'hello';\r\n%mend; `

    const expectedOutput = `/**\r\n  @file\r\n  @brief <Your brief here>\r\n\r\n  <h4> SAS Macros </h4>\r\n\r\n**/\r\n%macro test();\r\n  %put 'hello';\r\n%mend test;\r\n`

    const output = await formatText(text)

    expect(output).toEqual(expectedOutput)
  })

  it('should add undeclared macros to the header', async () => {
    jest
      .spyOn(getLintConfigModule, 'getLintConfig')
      .mockImplementationOnce(() =>
        Promise.resolve(
          new LintConfig(getLintConfigModule.DefaultLintConfiguration)
        )
      )
    const text = `%mf_b()\n%mf_a()`

    const expectedOutput = `/**
  @file
  @brief <Your brief here>

  <h4> SAS Macros </h4>
  @li mf_a.sas
  @li mf_b.sas

**/
%mf_b()
%mf_a()`

    const output = await formatText(text)

    expect(output).toEqual(expectedOutput)
  })

  it('should remove unused macros from the header', async () => {
    jest
      .spyOn(getLintConfigModule, 'getLintConfig')
      .mockImplementationOnce(() =>
        Promise.resolve(
          new LintConfig(getLintConfigModule.DefaultLintConfiguration)
        )
      )
    const text = `/**
  @file
  @brief test
  <h4> SAS Macros </h4>
  @li mf_unused.sas
**/
%mf_used()`

    const expectedOutput = `/**
  @file
  @brief test

  <h4> SAS Macros </h4>
  @li mf_used.sas

**/
%mf_used()`

    const output = await formatText(text)

    expect(output).toEqual(expectedOutput)
  })

  it('should honour a header override', async () => {
    jest
      .spyOn(getLintConfigModule, 'getLintConfig')
      .mockImplementationOnce(() =>
        Promise.resolve(
          new LintConfig(getLintConfigModule.DefaultLintConfiguration)
        )
      )
    const text = `/**
  @file
  @brief test
  @sasjslint {"noUnusedMacros": false}

  <h4> SAS Macros </h4>
  @li mf_unused.sas

**/
%mf_used()`

    const output = await formatText(text)

    // noUndeclaredMacros still adds mf_used; noUnusedMacros is off for this
    // file, so mf_unused stays.
    expect(output).toContain('@li mf_used.sas')
    expect(output).toContain('@li mf_unused.sas')
  })

  it('should keep the header entries a file lists in ignoredMacros', async () => {
    jest
      .spyOn(getLintConfigModule, 'getLintConfig')
      .mockImplementationOnce(() =>
        Promise.resolve(
          new LintConfig(getLintConfigModule.DefaultLintConfiguration)
        )
      )
    const text = `/**
  @file
  @brief test
  @sasjslint {"ignoredMacros": ["mymac_a"]}

  <h4> SAS Macros </h4>
  @li mymac_a.sas
  @li mf_unused.sas

**/
%let rc=%&dispatch();`

    const output = await formatText(text)

    // The dynamic target survives format-on-save; the unlisted entry goes.
    expect(output).toContain('@li mymac_a.sas')
    expect(output).not.toContain('@li mf_unused.sas')
  })

  it('reprints first and applies the rules to its output', async () => {
    // The engine is the caller's: lint carries no SAS printer of its own. What
    // this asserts is the contract - called once, with the configured casing, and
    // before the rules, so a trailing space the engine leaves is still removed.
    const calls: Array<{ text: string; keywordCase: string }> = []
    const reprint = async (text: string, options: { keywordCase: string }) => {
      calls.push({ text, keywordCase: options.keywordCase })
      return 'data foo;   \nrun;'
    }

    const output = await formatText(
      'DATA foo;   \nRUN;',
      new LintConfig({ keywordCase: 'lower', hasDoxygenHeader: false }),
      { reprint }
    )

    expect(calls).toEqual([
      { text: 'DATA foo;   \nRUN;', keywordCase: 'lower' }
    ])
    expect(output).toEqual('data foo;\nrun;')
  })

  it('does not reprint when no engine is supplied', async () => {
    // The behaviour a caller without @sasjs/sas-language sees, unchanged.
    const text = 'data foo;\nrun;\n'
    const output = await formatText(
      text,
      new LintConfig({ hasDoxygenHeader: false }),
      {}
    )
    expect(output).toEqual('data foo;\nrun;\n')
  })

  it('lets a reprint rejection through', async () => {
    // The engine names what it could not do; swallowing that would return a
    // buffer that looks formatted and is not.
    const reprint = async () => {
      throw new Error('SAS language data is missing: /nope/pubsdata/Procedures')
    }

    await expect(
      formatText('data foo;\nrun;\n', new LintConfig({}), { reprint })
    ).rejects.toThrow(/data is missing/)
  })
})
