# Zotero Manager for Obsidian

[![GitHub release](https://img.shields.io/github/v/release/jsglazer/zotero-manager?logo=github)](https://github.com/jsglazer/zotero-manager/releases) [![License](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/jsglazer/zotero-manager/blob/main/LICENSE) [![Made with Claude](https://img.shields.io/badge/Made_with-Claude-D97756?logo=anthropic)](https://claude.ai) [![Gemini Flash Antigravity](https://img.shields.io/badge/Gemini%20Flash-Antigravity-4f86f7?logo=google-gemini&logoColor=white)](https://github.com/google-gemini) [![CI](https://github.com/jsglazer/zotero-manager/actions/workflows/ci.yml/badge.svg)](https://github.com/jsglazer/zotero-manager/actions/workflows/ci.yml) [![CodeQL](https://github.com/jsglazer/zotero-manager/actions/workflows/codeql.yml/badge.svg)](https://github.com/jsglazer/zotero-manager/actions/workflows/codeql.yml) [![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/jsglazer/zotero-manager/badge)](https://securityscorecards.dev/viewer/?uri=github.com/jsglazer/zotero-manager)

An Obsidian plugin for querying and importing bibliographic information, PDF annotations, notes, and citations from [Zotero](https://www.zotero.org/). Built as a modernized replacement for [obsidian-zotero-integration](https://github.com/mgmeyers/obsidian-zotero-integration), with full feature parity, native Zotero 6 annotation support, and a Zotero Web API fallback mode.

---

## Features

- **Insert citations** — trigger Zotero's item picker and insert formatted citations directly at the cursor (LaTeX, BibLaTeX, Pandoc, formatted citation/bibliography, or custom Nunjucks template)
- **Import annotations** — pull PDF highlights, underlines, notes, and image annotations from Zotero directly into Obsidian
- **Import notes** — import Zotero text notes (including embedded annotation links) as Obsidian files
- **Cite key autocomplete** — type `@` in any note to trigger fuzzy-search autocomplete over your entire Zotero library
- **Create Zotero link** — pick an item and insert a clickable **Open in Zotero** link at the cursor
- **Data explorer** — sidebar view to inspect the full data object available to your templates
- **Connection status** — live Linked / Not Linked indicator in settings
- **Web API fallback** — when Zotero isn't running, commands search your library through the Zotero Web API instead

---

## Requirements

### Primary mode (recommended)
- [Zotero](https://www.zotero.org/) running on your machine
- [Better BibTeX for Zotero](https://retorque.re/zotero-better-bibtex/) plugin installed in Zotero

### Fallback mode
- A [Zotero Web API key](https://www.zotero.org/settings/keys) and your Zotero user/group ID (configured in plugin settings)

Obsidian 1.11.4 or later is required.

> **Desktop only.** This plugin requires the Obsidian desktop app.

---

## Installation

1. Download `manifest.json`, `main.js`, and `styles.css` from the [latest release](https://github.com/jsglazer/zotero-manager/releases).
2. Create a folder at `<your-vault>/.obsidian/plugins/zotero-manager/`.
3. Place all three files in that folder.
4. In Obsidian → Settings → Community plugins, enable **Zotero Manager**.

---

## Setup

### 1. Connect to Zotero

Open **Settings → Zotero Manager**. The **Linked** / **Not Linked** badge next to the Database selector shows your connection status.

- **Zotero** (default) — uses port 23119
- **Juris-M** — uses port 24119
- **Custom** — specify your own port

If Better BibTeX is not available, configure the Web API fallback as described below.

### 1a. Zotero Web API fallback (optional)

Use this when Zotero is not running locally, or Better BibTeX is not installed.

**Step 1 — Create an API key**

1. Log in to [zotero.org](https://www.zotero.org/) and go to **Settings → Security → Applications → Create new private key**.
2. Give the key a name (e.g. *Obsidian*).
3. Under **Personal Library**, enable **Allow library access** and **Allow notes access**.
4. If you use group libraries, enable **Allow library access** for each group under **Default Group Permissions** or individually.
5. Click **Save Key** and copy the key string shown — it is only displayed once.

**Step 2 — Find your user ID**

Your numeric user ID appears on the **Settings → Security** page (the same page where your API keys are listed).

**Step 3 — Enter credentials in Obsidian**

Open **Settings → Zotero Manager → Zotero Web API (fallback)**:

- **API key** — create or select a secret holding the key from Step 1. The key is kept in Obsidian's secret storage on this device, not in the vault, so enter it once on each device. A key saved by a version before 1.1.19 is moved there automatically.
- **User / group ID** — enter your numeric user ID from Step 2, or `groups/ID` to use a group library

The plugin will automatically use the Web API whenever the local Zotero/BBT connection is unavailable.

Click **Test** to check the credentials; the badge next to it shows **Valid** or **Invalid**.

In fallback mode every command that normally opens Zotero's picker opens a search box in Obsidian instead, where you choose one item. Some things differ from the Better BibTeX connection:

- **Cite keys** are available only if Zotero has synced them: as the native citation key field (Zotero 8), or pinned by Better BibTeX in the Extra field. Pandoc, LaTeX, BibLaTeX and template citations, **Import notes** and **Export to Markdown** need one and say so if it is missing.
- **Annotation images**, **related items** and local attachment paths are not available.
- **Autocomplete** and the public API use Better BibTeX only. Autocomplete keeps the cite keys it has already loaded.

### 2. Create citation formats

Each citation format becomes an Obsidian command under **Insert citation: [name]**.

| Format | Output example |
|--------|---------------|
| Pandoc | `@smith2020` |
| LaTeX | `\cite{smith2020}` |
| BibLaTeX | `\autocite{smith2020}` |
| Formatted citation | (APA, Chicago, etc.) |
| Formatted bibliography | Full reference entry |
| Template | Any Nunjucks output |

### 3. Create export formats

Each export format becomes an **Export to Markdown: [name]** command. Configure:

- **Template path** — path to a Nunjucks `.md` template in your vault
- **Output path template** — where to save the exported note (e.g. `Literature/{{citekey}}.md`)
- **Image output path** — where to save exported annotation images (e.g. `assets/{{citekey}}`)
- **CSL style** — optional citation style for the `bibliography` template variable

Paths always stay inside the vault: `..` segments and leading slashes in a rendered path are dropped. Renaming a format keeps its hotkeys.

### 4. Configure note import

Set a **Note import folder** (with autocomplete) for the **Import notes** command. Toggle **Open note after import** to automatically open newly created files.

### 5. Configure color labels (optional)

Under **Settings → Zotero Manager → Annotations → Color labels**, you can rename each of Zotero's eight fixed annotation colors to a label that fits your workflow. The left column shows the Zotero color name (which cannot be changed in Zotero); the right column is the label that appears in imported notes and in the `colorLabel` template variable.

**Defaults:**

| Zotero color | Default label |
|--------------|--------------|
| Yellow | Key |
| Red | Nav |
| Green | Argument |
| Blue | Background |
| Purple | Source |
| Magenta | Error |
| Orange | Definition |
| Gray | Date |

Leaving a field blank reverts it to its default.

**Syncing from Enhanced Notes:** if you maintain your color labels in the [Enhanced Notes](https://github.com/jsglazer/enhanced-notes) Zotero plugin instead, click **Sync from Enhanced Notes** above the list to pull them in over HTTP (same local Zotero server BBT uses). Requires an Enhanced Notes build that exposes `/enhanced-notes/color-labels`; sync is one-way and manual — it won't overwrite this list automatically or watch for changes.

---

## Commands

| Command | Description |
|---------|-------------|
| **Insert citation: [name]** | Opens Zotero picker; inserts formatted citation at cursor |
| **Export to Markdown: [name]** | Opens Zotero picker; exports item to a Markdown note |
| **Import notes** | Opens Zotero picker; imports Zotero notes + PDF annotations as files |
| **Insert notes into current document** | Inserts Zotero notes + annotations inline at cursor |
| **Open data explorer** | Opens sidebar with the full template data object for a selected item |
| **Refresh cite key cache** | Forces a refresh of the cite key list used for autocomplete |
| **Create Zotero link** | Opens Zotero picker; inserts an **Open in Zotero** link at the cursor that opens the item's PDF, or selects the item if it has none |

---

## Dataview Integration

Zotero Manager integrates with the [Dataview](https://github.com/blacksmithgu/obsidian-dataview) plugin automatically — no configuration required. If Dataview is installed and enabled, the plugin injects a `citekeys` field into Dataview's index for every note that contains citations.

> **No files are modified.** Fields are injected directly into Dataview's in-memory index at runtime, exactly as the Obsidian Annotation Manager plugin does. Your notes stay clean.

### Which citations are detected

| Format | Example | Detected |
|--------|---------|---------|
| Pandoc | `@smith2020` | ✅ |
| Pandoc bracketed | `[@smith2020]` or `[@key1; @key2]` | ✅ |
| LaTeX `\cite` | `\cite{smith2020}` | ✅ |
| LaTeX variants | `\autocite{}`, `\parencite{}`, `\textcite{}`, etc. | ✅ |
| Formatted citation | (Smith, 2020) | ❌ (no parseable key) |
| Template output | depends on template | ✅ if `@key` or `\cite{}` pattern used |

`@`-prefixed tokens inside fenced ` ``` ` code blocks and inline `` `code` `` spans (decorators, npm scopes, email addresses, etc.) are ignored, so they never pollute the `citekeys` field.

### Datacore and Bases compatibility

- **[Datacore](https://github.com/blacksmithgu/datacore)**: not currently supported. Datacore builds its own index independently of Dataview and does not expose a public API for another plugin to inject a computed field (the equivalent of Dataview's `page.fields.set()`) into that index.
- **[Bases](https://obsidian.md/help/bases)**: not currently supported. Bases properties come only from note frontmatter, `file` metadata, or in-file `formula` expressions (`BasesPropertyType = 'note' | 'formula' | 'file'`) — there is no plugin-registrable property source, so a `citekeys` field can't be injected the way it is for Dataview without writing it into frontmatter.

### Querying with Dataview

**Find all notes that cite a specific paper:**
```dataview
TABLE file.link, citekeys
FROM "Notes"
WHERE contains(citekeys, "smith2020")
```

**List all cited papers across a folder:**
```dataview
TABLE citekeys
FROM "Literature"
WHERE citekeys
```

**Find notes citing multiple specific papers:**
```dataview
TABLE file.link
FROM "Notes"
WHERE contains(citekeys, "smith2020") AND contains(citekeys, "jones2021")
```

**Imported notes** (via **Import notes** command) also get a `citekeys` field injected automatically with the Zotero item's cite key.

**Exported notes** (via **Export to Markdown**) are queryable via their template frontmatter — any fields you put in your template's YAML block (e.g. `citekey`, `title`, `year`) are natively visible to Dataview without any injection.

---

## Cite Key Autocomplete

Type `@` in any note to open a fuzzy-search suggestion list over your Zotero library. Select an entry to insert using the configured **Insertion template** (default: `[[{{citekey}}]]`).

Cite keys are loaded the first time you use autocomplete. Run **Refresh cite key cache** to pick up items added to Zotero since then.

---

## Templates

Export templates use [Nunjucks](https://mozilla.github.io/nunjucks/) syntax. A basic example:

```markdown
---
citekey: {{citekey}}
title: "{{title}}"
authors: {{authorString}}
year: {{year}}
---

# {{title}}

{{bibliography}}

## Notes

{% for note in notes %}
{{note.note}}
{% endfor %}

## Annotations

{% for attachment in attachments %}
{% for annotation in attachment.annotations %}

### {{annotation.colorLabel}} — p. {{annotation.pageLabel}}

{{annotation.annotatedText}}

{{annotation.comment}}

[Go to annotation]({{annotation.desktopURI}})
{% endfor %}
{% endfor %}
```

### Available template variables

| Variable | Description |
|----------|-------------|
| `citekey` | Better BibTeX cite key |
| `title` | Item title |
| `authorString` | Authors formatted as "Family, Given; ..." |
| `firstAuthor` | Last name of first author |
| `year`, `month`, `day` | Publication date parts |
| `bibliography` | Formatted bibliography entry (HTML → Markdown) |
| `collections` | Array of `{ name, fullPath }` |
| `tags` | Array of `{ tag }` |
| `tagNames` | Comma-separated tag names |
| `hashTags` | Space-separated `#hashtags` |
| `notes` | Array of Zotero note objects |
| `attachments` | Array of attachment objects (each with `annotations`) |
| `importDate` | Moment.js date of this import |
| `desktopURI` | `zotero://select/...` link to open item in Zotero |

#### Annotation variables (inside `attachment.annotations`)

| Variable | Description |
|----------|-------------|
| `type` | `highlight`, `underline`, `note`, `image` |
| `color` | Hex color |
| `colorCategory` | Zotero color name: Yellow, Red, Green, … |
| `colorLabel` | User-defined label (see Color labels setting); falls back to `colorCategory` |
| `annotatedText` | Highlighted/underlined text |
| `comment` | User's annotation comment |
| `pageLabel` | Page label string |
| `page` | Page index (1-based) |
| `desktopURI` | `zotero://open-pdf/...` deep link to annotation |
| `tags`, `allTags`, `hashTags` | Annotation tags |

### Persist blocks

Exporting an item again rewrites its note from the template. Wrap a section in `{% persist "key" %}...{% endpersist %}` to keep what you write there. Give each block in a note its own key.

```markdown
{% persist "my-notes" %}
Default text for the first export.
{% endpersist %}
```

The exported note marks the section with `%%{persist "my-notes"}%%` and `%%{endpersist}%%`, which reading view hides. Write between the two markers and leave them in place.

If the existing note has no persist blocks, or the text in one would be lost (a marker was deleted, or the template no longer has that key), you are asked before the note is overwritten. Text outside persist blocks is always replaced.

---

## Annotation import format

When using **Import notes**, PDF annotations are formatted as:

```markdown
## Key — p. 12

The key finding was that treatment effects vary significantly by subgroup.

This contradicts the Smith 2019 meta-analysis.

```

The heading uses the **color label** configured in Settings (e.g. `Key` for a yellow highlight). To use raw Zotero color names instead, set each label to match its color (Yellow, Red, etc.).

- Highlights and underlines with both annotated text and a comment render each as a bullet
- Notes and images show the comment text

---

## Public API

Other Obsidian plugins can call Zotero Manager's citation/bibliography functions directly instead of running a second BBT integration against the same library:

```ts
const zm = app.plugins.plugins['zotero-manager']?.api;
if (zm && zm.version >= 1 && (await zm.isAvailable())) {
	const html = await zm.getBibliography([{ key: 'smith2020', library: 1 }]);
}
```

The surface is read-only (no settings access, no writes) and versioned — check `zm.version` before calling anything else. See `src/api.ts` for the full `ZoteroManagerAPI` interface (`isAvailable`, `getBibliography`, `getCitation`, `getItemJSON`, `getCSLJSON`, `getBibLaTeX`, `getAllCiteKeys`).

For pandoc or LaTeX, pick the export by its format. `getCSLJSON(keys, libraryID)` returns CSL-JSON items (Better CSL JSON) for `pandoc --citeproc`. `getBibLaTeX(keys, libraryID)` returns a BibLaTeX `.bib` (Better BibLaTeX) for biblatex/biber. `getItemJSON` returns BetterBibTeX JSON — Zotero-native fields, notes and attachments, which is what the note templates use — and is **not** CSL-JSON, so citeproc can't read it. `getCSLJSON` and `getBibLaTeX` need 1.1.15 or later.

---

## Troubleshooting

**"Cannot connect to Zotero"**
- Ensure Zotero is running
- Ensure Better BibTeX is installed and enabled in Zotero
- Check that the port in settings matches BBT's server port (Zotero → Edit → Preferences → Better BibTeX → Automatic export)

**Citation commands not appearing**
- Commands are registered when formats are saved; if a command is missing, open settings, verify the format is listed, and re-save.

**Annotations not appearing in imported notes**
- Requires Zotero 6 or later (annotations must be stored natively in Zotero, not via ZotFile)
- Open the PDF in Zotero's built-in reader and create annotations there

**Screen stays on Zotero after picking an item**
- This is handled automatically via the Electron window API. If it still occurs, click the Obsidian icon in the dock/taskbar to return.

---

## Differences from obsidian-zotero-integration

| Feature | obsidian-zotero-integration | zotero-manager |
|---------|---------------------------|----------------|
| PDF annotation extraction | External binary (downloaded from GitHub) | Zotero 6 native API — no binary needed |
| Zotero Web API fallback | No | Yes |
| Obsidian API | Outdated (1.1.x) | Current (1.11.4+) |
| TypeScript | Loose | Strict |
| Overwrite protection | None | Confirm modal before overwriting |
| Cite key autocomplete | Yes | Yes |
| Template engine | Nunjucks | Nunjucks (compatible) |

---

Build with Claude!

## License

MIT
