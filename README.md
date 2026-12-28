# Code UML

Draws an interactive UML diagram of the functions and classes in a file or a whole project, and how they relate. Everything runs on your computer; no code is sent anywhere.

Reads JavaScript, TypeScript, Python, Java, C#, C, C++, Go, Rust, PHP, Ruby, Kotlin, Swift, and the scripts in Vue, Svelte and HTML files.

## In VS Code

Install `code-uml.vsix` (Extensions panel, `…` menu, *Install from VSIX*), then:

| To see | Do this |
| --- | --- |
| The open file | `Ctrl+Alt+U`, or the diagram button at the top right of the editor |
| One function | Right-click inside it, *Diagram Function at Cursor* |
| A project or folder | Right-click a folder, *Diagram Project*, or run it from the command palette |

The diagram updates when you save.

## From a terminal

    npm link
    code-uml src/app.py --root .
    code-uml . -o diagram.html
    code-uml . -f mermaid

The HTML file is self-contained, so you can send it to someone. Mermaid, PlantUML and JSON are also available.

## As a library

```js
const { analyze, toHtml, toMermaid } = require('code-uml');

const model = await analyze('src/app.py', { root: '.' });
model.nodes;  // functions and classes
model.edges;  // { from, to, kind: 'call' | 'creates' | 'ref' | 'extends' | 'implements' | 'has', lines }
fs.writeFileSync('diagram.html', toHtml(model));
```

## Reading the diagram

- A grey area is a file. A box with sections is a class: its fields, then its methods. A rounded box is a function.
- Lines run from the caller to what it calls. Lines beside a class's methods are calls inside that class. `↻` means a function calls itself.
- `+` public, `−` private, `#` protected, `~` visible within the package. Underlined is static, italic is abstract.
- Click to highlight and list links. Double-click to go in. Click a legend entry to hide that kind of line.

## Limits

The code is read, not run, so calls that are only decided at run time (reflection, `obj[name]()`, untyped values) can be missing. When a receiver's type is unknown but only one method in the project has that name, the call is drawn dotted as a *likely call*.
Files over 1 MB, minified files, dependencies and anything in `.gitignore` are skipped.
