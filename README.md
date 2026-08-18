# SystemRDL support for VS Code

Provides syntax highlighting, snippets, and PeakRDL-style formatting for Accellera's SystemRDL 2.0.

![Sample](images/sample.png)

For more free & open-source SystemRDL tools, check out the [SystemRDL project on GitHub](https://github.com/SystemRDL)!

## Formatting

The extension implements the [PeakRDL SystemRDL Style Guide](https://peakrdl.readthedocs.io/en/latest/style-guide.html).

Format a file with **Format Document** (`Ctrl+Shift+I` on Linux, `Shift+Alt+F` on Windows, `Shift+Option+F` on macOS). To format on save, enable `editor.formatOnSave` for SystemRDL.

**Automatically fixed**

- 4-space indentation (tabs converted to spaces)
- Consistent indent inside `{ ... }` and parameter lists
- Opening `{` on the same line as its statement; instance name on the closing-brace line
- Spaces around assignment and expression operators
- Spaces before/after braces (`field { ... } inst;`, except `};`)
- One property assignment per line
- Long `desc` strings wrapped as multi-line quoted blocks

**Reported, not rewritten** (names are often copied from datasheets)

- Component type and instance names should be lowercase
- Parameters and Verilog-style macros should be uppercase
- Avoid repeating a parent name as a prefix (`spi_ctrl_en` inside `spi_ctrl`)

## Settings

| Setting                             | Default | Meaning                                                |
| ----------------------------------- | ------- | ------------------------------------------------------ |
| `systemrdl.format.stackSwHw`        | `false` | Keep consecutive `sw` / `hw` assignments on one line   |
| `systemrdl.format.wrapColumn`       | `100`   | Wrap width for long `desc` strings                     |
| `systemrdl.format.wrapDescriptions` | `true`  | Wrap long descriptions                                 |
| `systemrdl.style.check`             | `true`  | Enable style diagnostics                               |
| `systemrdl.style.checkFormatting`   | `true`  | Indent, brace, spacing, and property-per-line warnings |
| `systemrdl.style.checkNames`        | `true`  | Identifier case hints                                  |
| `systemrdl.style.checkPrefixes`     | `true`  | Unnecessary prefix hints                               |

