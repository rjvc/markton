# Welcome to Markton

Write on the left, read on the right. Everything is saved to the server automatically, as plain `.md` files you can open with any editor.

## What works

- **Bold**, *italic*, ~~strikethrough~~ and `inline code`
- Tables, task lists and links
- Math with KaTeX
- Diagrams with Mermaid
- Syntax highlighting in code blocks

### Task list

- [x] Open Markton for the first time
- [ ] Create your first document
- [ ] Set up a backup of the data folder

### Table

| Format | How to export |
| --- | --- |
| Markdown | Export menu, Markdown |
| HTML | Export menu, HTML |
| PDF | Export menu, PDF (uses the browser's print dialog) |

### Math

Rest energy is $E = mc^2$. As a block:

$$
\int_0^1 x^2\,dx = \frac{1}{3}
$$

### Diagram

```mermaid
flowchart LR
  A[Write] --> B[Save]
  B --> C[Export]
```

### Code

```js
function greet(name) {
  return `Hello, ${name}`;
}
```

> Shortcuts: `Ctrl+S` saves right away, `Ctrl+B` bold, `Ctrl+I` italic, `Ctrl+K` link, `Ctrl+P` opens a note by name.

### Links between notes

Type `[[` and pick a note from the list, for example [[Welcome]]. The **About this note** panel lists, under **Backlinks**, the notes that link to the current one.

### Organise

- **Folders**: create one with the button next to *New document*, or type `Folder/Name` when creating a note
- **Favourites**: the star next to the title
- **Images**: paste or drag them into the editor
- **Version history**, **public links** and **backup**: the `⋯` menu

When you no longer need this note, delete it: it won't come back.
