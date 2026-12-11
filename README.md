# Markton

A self-hosted Markdown notes app: you write in the browser or on your phone, and your notes stay on your own server.

[![License: MIT](https://img.shields.io/github/license/rjvc/markton)](LICENSE)
[![Latest release](https://img.shields.io/github/v/release/rjvc/markton)](https://github.com/rjvc/markton/releases)
[![Docker image](https://img.shields.io/badge/docker-ghcr.io%2Frjvc%2Fmarkton-2496ED?logo=docker&logoColor=white)](https://github.com/rjvc/markton/pkgs/container/markton)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/hero-dark.webp">
  <img src=".github/assets/hero-light.webp" alt="Markton with a project note open: the note list on the left, the note with its properties and a milestones table in the middle, and the outline, backlinks and properties on the right" width="1440">
</picture>

![A 23-second demo: a new note typed in Formatted mode, with a link to another note picked from the suggestions, a task with a due date and a tip callout from the / menu, then the same note in Read mode, first in the light theme and then in the dark one](.github/assets/demo.webp)

Your notes are plain `.md` files in ordinary folders, which you can open with any text editor or with Obsidian. Markton runs in a single container, with no database and no production dependencies, can back your notes up to a git repository, and gives your AI agents an API and an MCP server. Encrypted notes are encrypted in your browser and are built to hold up against a server you don't trust.

Markton is for one person: a single account, on as many devices as you like. [Install it with one command](#install).

- [Features](#features)
- [How Markton compares](#how-markton-compares)
- [Install](#install)
- [Run from source](#run-from-source)
- [Configuration](#configuration)
- [Backups](#backups)
- [Encrypted notes](#encrypted-notes)
- [API and MCP](#api-and-mcp)
- [Updating](#updating)
- [Security](#security)
- [Contributing](#contributing)

## Features

### Editor: Markdown, Split, Formatted and Read

![The same note as Markdown source on the left and rendered on the right, with a properties box, tags as pills, a warning callout and a table](.github/assets/editor.webp)

Each note opens in one of four modes, from the switch in the header (`Ctrl+E` moves to the next one):

- **Markdown**: the source, in a CodeMirror 6 editor with syntax highlighting, list continuation and find and replace.
- **Split** (wide screens): Markdown and the preview side by side, with synced scrolling.
- **Formatted**: you write straight into the formatted text. The Markdown only shows on the line you are editing, and the `.md` file stays exactly as you typed it.
- **Read**: the rendered note, read-only. Clicks select text as usual (double-click a word, triple-click a paragraph); switch to Formatted or Markdown with the mode control in the header to edit.

The preview renders tables, task lists, math (KaTeX), Mermaid diagrams, code with syntax highlighting, images and PDFs. Notes link to each other with `[[Note]]`, `[[Note#Heading]]` or `[[Note|text]]`, and `![[Note]]` embeds one note in another. The *About this note* panel shows the outline, the backlinks, unlinked mentions, properties and tags.

### Callouts

![A kitchen renovation note: on the left the Markdown with four callouts, on the right the same callouts drawn as coloured boxes with an icon and a title; in the sidebar the Books, Home and Recipes folders have their own colours](.github/assets/callouts.webp)

A quote whose first line is `[!type]`, with an optional title on the same line, becomes a callout: a coloured box with an icon and a title.

```markdown
> [!warning] Before the plumber comes
> Turn the water off at the main.
```

There are six types: `note`, `tip`, `warning`, `danger`, `success` and `quote`. The usual synonyms work too:

| Type | Synonyms |
| --- | --- |
| `note` | `info`, `todo`, `abstract`, `summary`, `tldr`, `example` |
| `tip` | `hint`, `important` |
| `warning` | `caution`, `attention` |
| `danger` | `error`, `bug`, `failure`, `fail`, `missing` |
| `success` | `check`, `done` |
| `quote` | `cite` |

Without a title, the callout is titled after its type (*Warning*, *Tip*, …). An unknown type looks like a note, titled with the word you wrote. A `+` or `-` after the type (`> [!tip]-`, which folds a callout elsewhere) is accepted, but the callout always shows open.

Callouts are drawn in Formatted and Read mode, the preview, public links and HTML export. The `.md` file stays plain Markdown, and any other editor shows a quote. To insert one, type **/ Callout** and pick the type; selected text goes inside the callout.

### Slash menu and blocks

![Typing /tab inserts a table and /todo a task; the note then shows the table and the task formatted](.github/assets/slash-menu.gif)

Type `/` at the start of a line (or after a space) to insert a block: headings, lists, tasks, a task with a due date, quotes, callouts, code blocks, tables, math, Mermaid diagrams, images and files, links, embedded notes, today's date, properties and views. It filters as you type (`/tab`, `/h2`, `/todo`) and works in Markdown and Formatted mode. The same commands are in the formatting toolbar under **Insert**.

### Tasks

![The Tasks page grouped by date: overdue, today, next 7 days, later and no date](.github/assets/tasks.webp)

Every `- [ ]` in every note shows up on the **Tasks** page (`Alt+T`), grouped by date or by note, and filtered by status, tag, folder or text. Ticking a box there edits the note. A date on the task line, `📅 2026-12-08` or `@2026-12-08`, gives it a due date, shown as a small chip that turns red when the task is overdue.

### Properties and views

![A reading list note: on the left the Markdown with two view queries, on the right the table of books the first query produces](.github/assets/views.webp)

**Properties** are YAML front matter at the top of a note (`status: active`, `due: 2026-12-04`, `tags: [web, q4]`). They show as a compact table, with tags as pills, are edited in place in Formatted mode, and the editor suggests keys and values that already exist in other notes. The sidebar search filters by them (`status:active`), and so does the API.

A **view** is a ` ```vista ` code block with a small query. It renders as a table, a list or a task list that updates itself when notes change:

````markdown
```vista
from: folder "Clients" #active
where: status = active and date >= 2026-01-01
sort: date desc
columns: name, status, date
type: table
```
````

One instruction per line; each is optional, but a view needs at least one:

- `from:` where the notes come from: `folder "Name"` (with its subfolders) and `#tags`. A view only sees the notes of the current space; `from: all` (or no folder) means the whole space.
- `where:` conditions on properties: `=`, `!=`, `>`, `>=`, `<`, `<=`, `contains`, `not contains`, a bare name (`urgent`: the property is set) or `not urgent`, joined with `and` and `or` (`and` binds tighter; there are no parentheses). Comparisons ignore accents and case; numbers and dates compare as such; `today`, `tomorrow`, `yesterday` and `today + 7` are dates; `yes` and `no` are true and false.
- `sort:` one or more fields, `desc` to reverse (empty values go last).
- `columns:` the fields to show (by default the name and the fields the query uses).
- `type:` `table` (the default), `list` or `tasks`; `limit:` how many rows (200 by default).
- The note's own fields are `name`, `folder`, `path`, `modified` and `tags`; everything else is a property (`prop.name` reads a property called `name`). With `type: tasks` there are also `text`, `done`, `due` and `line`, and `tasks: open | done | all` picks the status.
- A line starting with `#` is a comment.

On a public page a view shows neither the query nor the result, and an HTML export keeps the table as it was at that moment.

<details>
<summary>Views in Portuguese, and the keywords in both languages</summary>

Views written in Portuguese keep working, and the two languages can be mixed in the same view. The code block is always called `vista` (Portuguese for *view*), and the `/` menu writes the query in the app's language.

Portuguese keywords always count. Some English words already meant something in a Portuguese query (`and`, `or`, `contains`, `today`, `yes`, the fields `name`, `folder`, …): they only count as keywords in a view with at least one English instruction, so an old Portuguese view reads exactly as before.

| | English | Português |
| --- | --- | --- |
| Instructions | `from:` · `where:` · `sort:` · `columns:` · `type:` · `tasks:` · `limit:` | `de:` · `onde:` · `ordenar:` · `colunas:` · `tipo:` · `tarefas:` · `limite:` |
| In `from:` | `folder "Name"` · `all` | `pasta "Nome"` · `tudo` |
| In `type:` | `table` · `list` · `tasks` | `tabela` · `lista` · `tarefas` |
| In `tasks:` | `open` (or `to do`) · `done` · `all` | `abertas` (ou `por fazer`) · `feitas` · `todas` |
| In `sort:` | `asc` · `desc` · `ascending` · `descending` | `asc` · `desc` · `crescente` · `decrescente` |
| Joining conditions | `and` · `or` | `e` · `ou` |
| Conditions | `contains` · `not contains` · `has field` · `not field` · `no field` | `contém` · `não contém` · `tem campo` · `não campo` · `sem campo` |
| Values | `today` · `tomorrow` · `yesterday` · `today + 7` · `yes` · `no` | `hoje` · `amanhã` · `ontem` · `hoje + 7` · `sim` · `não` |
| Note fields | `name` · `folder` · `path` · `modified` (or `updated`) · `tags` · `note.name` | `nome` · `pasta` · `caminho` · `alterada` · `etiquetas` (ou `tags`) · `nota.nome` |
| Task fields | `text` (or `task`) · `done` · `due` (or `date`) · `line` | `texto` (ou `tarefa`) · `feita` · `data` · `linha` |

The operators (`=`, `!=`, `>`, `>=`, `<`, `<=`), `true`/`false` and `prop.field` are the same in both.

</details>

### Calendar and daily notes

![The home page in the dark theme: today's tasks next to a month calendar with marks on the days that have a daily note, tasks or overdue tasks](.github/assets/calendar-dark.webp)

`Alt+H` opens (or creates) today's note in the journal folder, from your *Daily note* template if there is one. The home page shows the overdue and due-today tasks, a month calendar of daily notes (a dot for a daily note, a square for open tasks, a red diamond for overdue ones), and your recent notes and favourites. Click a day to open or create its note.

### Spaces

![The space manager with two spaces, Personal and Work, and their note counts and sizes](.github/assets/spaces.webp)

Spaces are separate notebooks on the same server (Personal, Work, Clients). Each one is a top-level folder with its own notes, tags, tasks, templates, daily notes, trash and open tabs, and nothing from one shows up in another: not in the note list, search, links, views, the Tasks page, replace across notes or the calendar. Switch with the selector at the top of the sidebar or `Alt+S`; create, rename, merge, reorder and delete spaces in *Manage spaces…*. An API token can be limited to a single space.

### Encrypted notes

![A locked encrypted note asking for its passphrase, with a lock icon next to it in the note list](.github/assets/encrypted.webp)

**⋯ → Encrypt note…** encrypts a note in the browser with a passphrase (AES-256-GCM, key from PBKDF2-HMAC-SHA256). From then on the server, the history, the trash, the backups and the offline copy only ever hold the encrypted file: the passphrase and the text never leave the browser, and there is no recovery without the passphrase. An open note locks itself again when you close the tab, switch space, sign out or leave the app idle for 5 minutes (configurable from 1 to 60). See [Encrypted notes](#encrypted-notes-1) below for the file format and how to decrypt a note without Markton.

### Search

![Quick open with the fuzzy query "grdn" finding the note Garden plan](.github/assets/search.webp)

`Ctrl+P` opens a note by name, with fuzzy matching that ignores accents (`grdn` finds *Garden plan*); typing a name that doesn't exist creates the note. The sidebar search looks through titles and text, and understands `#tag` and `key:value` filters. `Ctrl+Shift+P` lists every command and every setting, and `Ctrl+Shift+H` replaces text across all notes, with a preview of each change (plain text or regular expressions).

### Version history

![The version history dialog comparing an older version of a note with the current one, line by line](.github/assets/history.webp)

Markton keeps a version of each note at most every 10 minutes of editing, up to 50 per note, with a line-by-line diff and one-click restore. Deleted notes go to the trash (kept 30 days by default) with their history. Edits made by agents are versioned too, so anything an agent overwrites can be recovered.

### Public links

![The share dialog for a recipe note, with a read-only public link, its expiry and buttons to copy or revoke it](.github/assets/share.webp)

Share a read-only link to a note, valid from one day to a year or with no expiry, and revoke it at any time. The public page only gets what it shows: no properties, no HTML comments, no view queries, and links to other notes reduced to their text. Its *About this note* panel (on the right, or behind a button on a phone) has the outline, the tags written in the text, the date of the last change and the word count; never the folder, backlinks or mentions. Encrypted notes can't be shared.

Embedded notes (`![[Note]]`, `![[Note#Section]]` and the embeds inside them) only show their name, unless you turn on **Include embedded notes** for the link. The dialog first lists the notes that will become visible; the link then keeps that list, which follows renames and moves. Those notes show their latest version under the same rules, and `#Section` embeds show only that section. Encrypted, deleted and trashed notes are never included. A note embedded after you shared stays out until you add it: the dialog flags it, and one click adds it. Turning the option off keeps the same link; revoking the link revokes everything.

### On your phone

<img src=".github/assets/mobile.webp" alt="Markton on a 390 px wide phone: a note in Formatted mode in the light theme, and the home page with today's tasks and the calendar in the dark theme" width="600">

Markton is a Progressive Web App (PWA): a website you can install like an app. Over HTTPS, install it from the browser menu (Android, Chrome, Edge) or with *Share → Add to Home Screen* (iPhone, iPad). The installed app opens in its own window, keeps a copy of your notes on the device and works offline: you can read, edit and create notes without a connection, and everything is sent when it comes back. It also appears in the system *Share* menu (shared text becomes a new note). On touch screens the formatting toolbar sits above the keyboard.

### API and MCP for agents

![The in-app API and MCP documentation, on the page that shows how to connect Claude Code, Claude Desktop and other clients](.github/assets/api.webp)

Your agents (Claude Code, Cursor, n8n, your own scripts) can search, read and write notes through an **MCP server** (Model Context Protocol, the standard way to give AI assistants tools) at `/mcp` and a **REST API** at `/api/v1`, with the same operations and a token you create in **Settings → Integrations**. With Claude Code:

```sh
claude mcp add --transport http markton https://notes.example.com/mcp --header "Authorization: Bearer <token>"
```

Then ask, in Claude Code, something like *"Read my note Website relaunch and add the decisions from this meeting to it"*: the agent finds the note with `search_notes`, reads it with `read_note` and appends with `update_note`, and the change shows up in the app (and in the note's history) right away. The app has a full reference page under **Settings → Integrations → Documentation**, with copy-ready configuration for each client. See [API and MCP](#api-and-mcp) below.

### And also

- **Organise**: folders (up to 4 levels), favourites, tags (`#idea`, `#project/markton`) with a tag list, drag and drop, multi-select, templates (`{{date}}`, `{{time}}`, `{{day}}`, `{{title}}`, `{{cursor}}`).
- **Folder colours**: **⋯ → Color** on a folder picks one of 8 colours (the same as the spaces'), or none. The colour is saved in that space's configuration, and it stays when the folder is renamed, moved to another space or restored from the trash.
- **Work with several notes**: tabs with a preview tab, back and forward history, and two notes side by side on wide screens.
- **Links stay right**: renaming or moving a note updates every `[[link]]` to it; unlinked mentions can be linked with one click.
- **Import and export**: import `.md` files or a whole folder of notes, with the images they use; export a note as Markdown, HTML (images included) or PDF; download everything as a `.zip`, and restore that `.zip` (or merge it) on this or another server from **Settings → Data and backup**, or by dropping it on the window.
- **Images and PDFs**: paste, drag or pick them; they are stored next to the notes.
- **Copy code**: code blocks, and inline code written with three or more backticks, have a copy button in Read and Formatted modes; in Read mode, one click on `single-backtick` code copies it. It also works over plain http.
- **Sync**: the app saves as you type, checks for changes from other devices every 20 seconds, and warns about conflicts.
- **Sign-in**: a password, plus optional two-step verification with an authenticator app (TOTP) or passkeys, recovery codes, "remember this device" and a list of active sessions.
- **Appearance**: light, dark or automatic theme, an accent colour, text size and width. The interface is in English and European Portuguese (it follows the browser; change it in **Settings → Appearance → Language**).
- **Keyboard first**: press `?` in the app for the full list of shortcuts.

## How Markton compares

| | Markton | Obsidian with Sync | Joplin Server | SilverBullet | Memos |
| --- | --- | --- | --- | --- | --- |
| Self-hosted | Yes | No: Sync is a hosted service | Yes | Yes | Yes |
| Notes as plain `.md` files | Yes | Yes | No: a database | Yes | No: a database |
| End-to-end encryption | Per note, opt-in | Yes, by default | Yes, opt-in | No | No |
| API and MCP | REST API and MCP server | CLI and plugin API | Data API and MCP in the desktop app | HTTP API, MCP (experimental) | REST and gRPC APIs, MCP server |
| License | MIT | Proprietary: free app, paid Sync | Personal-use license (apps: AGPL-3.0) | MIT | MIT |
| Install | One Docker container | Desktop and mobile apps | Docker, with SQLite or PostgreSQL | Docker or a single binary | Docker or a single binary |

From each project's own documentation, December 2026.

## Install

Pick one. Each keeps your notes in a volume (`markton_data`), and each ends in a short setup wizard in the browser. The wizard asks for a one-time **setup code** that the server prints in its log, then for your user name and password.

### Docker

```sh
docker run -d --name markton -p 3000:3000 -v markton_data:/data ghcr.io/rjvc/markton:latest
```

Open <http://localhost:3000> and paste the code shown by `docker logs markton`.

### Docker Compose

```sh
curl -fsSL -O https://raw.githubusercontent.com/rjvc/markton/main/deploy/docker-compose.yml
docker compose up -d
```

Open <http://localhost:3000> and paste the code shown by `docker compose logs markton`.

### Coolify

1. *+ New Resource* → *Public Repository* → `https://github.com/rjvc/markton`.
2. *Deploy*.
3. Open the domain Coolify generated, and paste the code from the service's *Logs* tab.

Coolify detects `docker-compose.yaml` at the root of the repository and picks the Docker Compose build pack, which keeps the notes in a persistent volume and gives the app a domain. Keep what it detects.

### The setup wizard

The wizard is in the browser's language (Portuguese for any Portuguese, English otherwise). Until the account exists, the language can be changed at the bottom of the page, and the account is created in the language chosen there.

If `/data` is not on a persistent volume, the wizard first explains how to fix that, and only goes on with an explicit choice (see [Keep the data on a volume](#keep-the-data-on-a-volume)). Then:

1. Enter the **setup code** from the server log: `docker logs markton` with Docker, `docker compose logs markton` with Docker Compose, the service's *Logs* tab in Coolify. It's in three groups of four characters, and it's what stops anyone who reaches a freshly published server before you from taking it over. It works once and for 1 hour; when it expires, or after too many wrong attempts, a new one is printed (restarting the server prints a new one too).
2. Choose the user name and the password (12 or more characters).
3. Optionally, turn on two-step verification (an authenticator app or a passkey), or skip it.
4. Optionally, set up the git backup, or skip it.
5. You're signed in: open the welcome note, created in the wizard's language.

Once the account exists, only the browser session that created it can finish steps 3 and 4 (also after reloading the page or restarting the server). Finishing or skipping step 4 completes the wizard for good: from then on `/configurar` takes you to the app and its API answers `404`, with or without a session, also after a restart (the state is kept in `.markton-assistente.json` in the data folder). An account set with `AUTH_USER` and `AUTH_PASS`, or created by the wizard of an earlier version, counts as completed. The account is kept in the data folder (`.markton-password.json`, with a scrypt hash of the password), so updating or re-creating the container keeps it. To define the account with variables instead, with no wizard, see [Configuration](#configuration).

### More on installing

- **HTTPS.** Markton serves plain HTTP. To reach it from other machines, put an HTTPS reverse proxy in front (Caddy, nginx, Traefik), set `TRUST_PROXY=true` and publish the port only to the proxy (`127.0.0.1:3000:3000`). Without a proxy keep `TRUST_PROXY` off (the default), or clients could fake their address in the `X-Forwarded-*` headers. Passkeys and the installable app need HTTPS (or `localhost`).
- **Start with the machine.** Add `--restart unless-stopped` to `docker run` (the Compose file already has it).
- **The image** is published for `linux/amd64` and `linux/arm64`, as `ghcr.io/rjvc/markton:latest` (the newest release) and `ghcr.io/rjvc/markton:vX.Y.Z`. To build it yourself from a clone: `docker build -t markton .`, then the `docker run` above with `markton` as the image.
- **Settings for Compose.** `AUTH_USER`, `AUTH_PASS`, `TZ` and `TRUST_PROXY` can go in a `.env` next to `docker-compose.yml`; the other settings under [Configuration](#configuration) go under `environment:` in `docker-compose.yml`.
- **Coolify, your own domain.** The generated domain is on your server's wildcard domain, or on `sslip.io` when there is none, and it's plain `http`. For your own domain, set it on the `markton` service, for example `https://notes.example.com:3000` (the `:3000` names the internal port; it doesn't expose it), and deploy again.
- **Coolify, upgrading.** If your *Docker Compose Location* points at the Coolify file in `deploy/`, change it to `/docker-compose.yaml`: the file moved to the repository root. It's the same file with the same volume, so the data stays. Installs made before the wizard existed keep their account: they have `AUTH_USER` set and the password Coolify generated then (`SERVICE_PASSWORD_MARKTON`), which is still used when `AUTH_USER` is set and `AUTH_PASS` is empty.

### Keep the data on a volume

Everything Markton stores (the account, the notes, the settings) lives in `/data`. In a container, `/data` must be a named volume or a folder on the host, or the next deploy starts with it empty: the setup wizard opens again and the notes are gone.

- **Docker**: `-v markton_data:/data` on `docker run`.
- **Compose**: the `markton_data` volume, as in both Compose files of this repository.
- **Coolify**: the Docker Compose build pack, which is what Coolify detects in this repository. The Dockerfile build pack also builds Markton, but then nothing keeps `/data`: each deploy starts a new container on an empty data folder (the previous one is left behind as an unnamed Docker volume). If you use it anyway, add a volume under *Persistent Storage* with the destination path `/data` before the first deploy.

Markton checks this on every start (on Linux, inside a container). It reads `/proc/self/mountinfo` and looks at the mount that holds `/data`. That mount counts as persistent if it's a named volume or a host folder. It doesn't count if nothing is mounted there (the container's own layer), or if it's an anonymous volume (what the Dockerfile's `VOLUME /data` gives when nothing is mounted, and a new container doesn't reuse it), a `tmpfs` or a Kubernetes `emptyDir`. With Docker itself in a container (Docker-in-Docker, sysbox), what counts is the volume of the inner Docker. The container is recognised by `/.dockerenv`, `/run/.containerenv`, `/proc/1/cgroup` or an `overlay` root. Outside a container, and on Windows or macOS, there's no check.

When the data isn't on a persistent volume, the log shows a warning on every start, and so does *Settings → Data and backup*. Before an account exists, the setup wizard won't create it: it explains how to fix the volume, and only goes on with an explicit **Continue for testing only: data will be lost on the next deploy**. That choice is saved in `/data` itself, so after the next deploy the wizard asks again. `ALLOW_EPHEMERAL_DATA=true` skips the question (for tests and CI); the warnings stay.

## Run from source

Markton needs Node.js 22.9 or newer, and `git` only for the automatic backup. The server has no production dependencies, so it runs straight from a clone:

```sh
git clone https://github.com/rjvc/markton.git
cd markton
cp .env.example .env    # optional: set AUTH_USER and AUTH_PASS (12+ characters) to skip the setup wizard
npm start               # http://localhost:3000, notes in ./data (the setup code is in this terminal)
```

`npm start` reads `.env` (variables already set in the environment win). To run the tests, install the development dependencies first:

```sh
npm ci
npm run lint
npm test                        # unit and integration
npx playwright install chromium # once (on Linux: --with-deps chromium)
npm run test:e2e                # end-to-end (Playwright)
```

The tests start their own servers with temporary data, so they need no `.env`. The screenshots in this README come from `npm run screenshots` (see [Contributing](CONTRIBUTING.md)).

## Configuration

Markton is configured with environment variables (a `.env` file next to `server.js` when running from source).

| Variable | Default | What it does |
| --- | --- | --- |
| `AUTH_USER` | | The user name. Set it together with `AUTH_PASS` to define the account here; without both, the [setup wizard](#the-setup-wizard) creates it on the first start |
| `AUTH_PASS` | | The password, 12 or more characters. Changing the user or the password ends every session and revokes every API token |
| `PORT` | `3000` | The port |
| `DATA_DIR` | `/data` | Where the notes are stored |
| `TZ` | `UTC` in the Compose file, otherwise the system's | Time zone, e.g. `Europe/Lisbon`. Decides what "today" is for daily notes and overdue tasks asked for through the API or MCP |
| `TRUST_PROXY` | `false` | `true` behind a reverse proxy that sets `X-Forwarded-For` and `X-Forwarded-Proto` (the client IP and the scheme then come from those headers) |
| `PUBLIC_URL` | | The fixed public address, e.g. `https://notes.example.com`. The accepted origin and the passkey origin then come from it instead of the request, and the cookie is always `Secure` over HTTPS |
| `COOKIE_SECURE` | `auto` | `auto`, `true` or `false`. With `auto` the cookie is `Secure` when the request arrives over HTTPS |
| `HSTS_SUBDOMAINS` | `false` | `true` adds `includeSubDomains` to HSTS |
| `SESSION_SECRET` | generated | Key that signs sessions (32+ characters). Without it one is generated and kept in the data folder |
| `SESSION_IDLE_DAYS` | `0` | Days without activity after which a session ends (`0` = off: a session lasts its full 7 days) |
| `REMEMBER_DAYS` | `30` | How long a device stays remembered ("Remember this device") |
| `DISABLE_2FA` | | `true` turns off the second factor, for emergencies (you lost your phone and the recovery codes). The log and the app warn while it is set |
| `WELCOME_LANG` | | Language of the welcome note created on the first start: `en` or `pt-PT`. Without it, the language of whoever signs in first |
| `TRASH_DAYS` | `30` | Days items stay in the trash before they are deleted (`0` = never) |
| `BACKUP_GIT_REPO` | | Private GitHub repository for the automatic backup, e.g. `me/markton-data` |
| `BACKUP_GIT_TOKEN` | | GitHub token with write access to that repository only |
| `BACKUP_GIT_URL` | | Instead of `BACKUP_GIT_REPO`: the full URL of any git server. Credentials in the URL are passed in a header, never written to disk |
| `BACKUP_GIT_HTTP` | | `true` to accept a plain `http://` `BACKUP_GIT_URL` on the Internet (for a server on your network, `BACKUP_GIT_ALLOW_PRIVATE` is enough) |
| `BACKUP_GIT_ALLOW_PRIVATE` | | `true` lets the git backup, *Test connection* and restore use a repository on the local network or on this server (Gitea, Forgejo…), over `https://` or `http://`. Only in the environment: the app can't turn it on. With it on, whoever configures backups in the app can reach hosts on your internal network |
| `BACKUP_GIT_BRANCH` | `main` | The backup branch |
| `BACKUP_INTERVAL_MIN` | `10` | Minutes between backups (with the repository in the environment; otherwise it is chosen in the app) |
| `API_REQUESTS_PER_MIN` | `120` | Requests per minute for each API token (API and MCP) |
| `API_MB_PER_MIN` | `20` | MB each API token may send per minute (at least `5`, the largest note) |
| `DISK_MIN_MB` | `256` | Below this much free disk space, agents can't write (`507`); the app still saves (`0` = no limit) |
| `ALLOW_EPHEMERAL_DATA` | | `true` lets the setup wizard create the account even when `/data` is not on a persistent volume (for tests and CI). The log and the app still warn (see [Keep the data on a volume](#keep-the-data-on-a-volume)) |
| `ALLOW_NO_AUTH` | | `true` starts without a password, **only** on a machine you trust with no outside access. The API and MCP are off, the log and the app warn, and the server only answers requests for `localhost` or `PUBLIC_URL` |

**Define the account with variables** (advanced), with no wizard: set both `AUTH_USER` and `AUTH_PASS` (12 or more characters). With Docker, `-e AUTH_USER=me -e AUTH_PASS='a-long-password'`; with Compose, in a `.env` next to `docker-compose.yml` (copy [`.env.example`](.env.example)); in Coolify, under *Environment Variables*, before deploying. With both set, the server works exactly as before the wizard existed. Setting only one of them is an error, and so is a password under 12 characters: the server refuses to start.

The password can also be changed in the app (**Settings → Account and security → Change password**): it is then stored as a scrypt hash in the data folder and wins over `AUTH_PASS`. Forgot it? Set `AUTH_USER` and a new `AUTH_PASS` on the server and restart: the password set in the app (or in the setup wizard) is forgotten, and the one in the environment works. To start over with the wizard instead, stop the server, delete `.markton-password.json` from the data folder and start it without `AUTH_USER` and `AUTH_PASS`: the notes stay, and the two-step verification, sessions and remembered devices of the old account are forgotten when the new account is created.

Some settings live in the app and apply on every device: the templates and journal folders and the daily note template (**Settings → Templates and journal**), the spaces, and whether images from other sites load in notes (**Settings → Editor and reading**).

## Backups

**Automatic, to a private git repository.** At the interval you choose (every 10 minutes by default), Markton commits what changed to a git repository, so you get an off-site copy with full history. It backs up the same as the `.zip` below (notes and folders, images and PDFs, version history, trash, spaces, settings, favourites, public links and the manifest) and never the sign-in secrets listed under *What a backup never has*. Only an allow-list goes in: any other hidden file stays out.

1. On GitHub, create an empty **private** repository, for example `markton-data`.
2. Create a fine-grained token (*Settings → Developer settings → Fine-grained tokens*) with access to that repository only and *Contents: Read and write*.
3. In **Settings → Data and backup** (or in the backup step of the first-run wizard), write the repository's `https://` address (for example `https://github.com/me/markton-data.git`) and the token, choose the interval, use **Test connection**, and save. No restart is needed.

The same place shows the status and the time of the last backup, the last error, and a **Back up now** button. The address has to be `https://` and can't point to a local or internal network (the same check as restoring, below).

The token is write-only. It is kept on the server in `.markton-backup-git.json` in the data folder, with permissions `600` (readable only by the user running Markton). On Windows there are no POSIX permissions, so the file has the data folder's permissions: keep that folder private. The token never comes back to the browser (the app only says it is *set*, with a *Replace* button). It never appears in logs or error messages, and it never goes into the `.zip` or the git backup. Changing the address asks for the token again, so a saved token is only ever sent to the address it was saved with. **Turn off** deletes the file.

**A repository on your own network.** By default the backup, *Test connection* and restore refuse addresses on a local or internal network (`localhost`, `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `::1`, `fc00::/7` and names that resolve to them), so the person configuring backups in the app can't use Markton to reach other machines. If your Gitea or Forgejo runs on your local network or on the same server, set `BACKUP_GIT_ALLOW_PRIVATE=true` in the server's environment and restart. Private addresses and `localhost` are then accepted, over `https://` or `http://`, for the backup push, *Test connection* and restore, including an address typed for a restore. `http://` to the Internet stays refused. The app shows that the option is on but can't turn it on or off. The risk: with it on, whoever configures backups in the app can reach hosts on your internal network.

The push, *Test connection* (`git ls-remote`) and the restore clone all run with the same protections:
- the address is checked before every push, and git connects only to the addresses that were checked (pinned DNS);
- no redirects;
- only the `https` protocol (`http` only where allowed above);
- no hooks, no submodules, no system or user git configuration;
- the token only in that command's environment, never on the command line or in the repository's configuration.

**Or in the server's environment.** Set `BACKUP_GIT_REPO=me/markton-data` and `BACKUP_GIT_TOKEN=<token>` (or `BACKUP_GIT_URL` for any git server; see *Configuration*) in the server's environment (with Compose, under `environment:` in `docker-compose.yml`; in Coolify, *Environment Variables*) and restart. When any of `BACKUP_GIT_REPO`, `BACKUP_GIT_URL` or `BACKUP_GIT_TOKEN` is set, the environment wins: the app shows that repository, says it comes from the environment, and doesn't let you edit it there. The same address checks apply to a repository set in the environment. When upgrading, a `BACKUP_GIT_URL` on your own network also needs `BACKUP_GIT_ALLOW_PRIVATE=true`, and `file://` and `ssh://` addresses are no longer accepted.

**Manual (.zip).** **Settings → Data and backup → Back up everything (.zip)** downloads all the content and preferences: the notes and folders of every space (as `.md`; encrypted notes stay encrypted), the images and PDFs, the version history, the trash, the list of spaces and their settings, the favourites, the public links, the synced settings (templates and journal folders, images from other sites, folder colours) and a manifest (`.markton-backup.json`: format, Markton version, date). On the server, copying the data folder also works: each note is a `.md` file in its folder, images and PDFs are in `.media`, the version history in `.historico` and the trash in `.lixo`.

**What a backup never has.** The password, two-step verification (TOTP and recovery codes), passkeys, sessions and remembered devices, API tokens and the server's session key. They only make sense on the instance that created them, and a lost `.zip` must not let anyone in; passkeys are also tied to the server's domain. After restoring on another server you keep that server's password and sign-in, and create new API tokens there.

**Restore a .zip.** **Settings → Data and backup → Restore backup (.zip)**, or drop the `.zip` on the window. Markton checks the whole file first (unsafe paths, symbolic links, unsupported compression or encryption, invalid JSON, invalid space names, at most 100,000 files and 2 GB unpacked, counted while unpacking) and shows a summary: date and version of the backup, notes, spaces, images, history and trash. Then:

- **Merge** adds what doesn't exist and replaces nothing. A note that already exists with different text comes in as *Name (2)*; identical notes are skipped. Older `.zip` files that only have notes are always merged.
- **Replace everything** (you type a confirmation word) leaves exactly what's in the backup. Your current notes, folders, `.media`, `.historico`, `.lixo` and settings, favourites and public links are moved, untouched, to a `.restauro-<date>` folder inside the data folder. Your password, 2FA, passkeys, sessions and tokens stay as they are, so you stay signed in.

The swap is all or nothing: if something fails half way (or the server stops), everything goes back to how it was, on the spot or at the next start. To undo a *Replace everything*, stop the server, move the notes, folders, `.media`, `.historico`, `.lixo` and the `.markton-config.json`, `.markton-meta.json` and `.markton-partilhas.json` files out of the data folder, move everything inside `.restauro-<date>` back into it, and start the server. Delete `.restauro-<date>` when you no longer need it.

**Restore from the git repository.** **Settings → Data and backup → Restore from backup repository** restores the latest commit, with the same summary, the same *Merge* and *Replace everything*, and the same checks as a `.zip`; the summary also shows the commit and its date. By default it reads the backup repository set on this server (in the app or in the environment). To restore another server's backup, type its `https://` address and a token that can read it: the token is only used for that restore and is never saved, logged or shown in errors (it travels in an HTTP header, not in the clone's remote). The repository is cloned with only the last commit, without checkout, hooks or submodules, into a temporary folder that is always deleted. Symbolic links and submodules in the repository are refused, and so are addresses that aren't `https://` (`file://`, `ssh://`, `git://`) or that point to a local or internal network (`localhost`, `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `::1`, `fc00::/7` and names that resolve to them). Limits: 2 GB for the clone, plus the `.zip` limits. Only the latest commit can be restored; for an older one, clone the repository and check out that commit (below). A repository made before Markton wrote the manifest can only be merged, and only its notes and images come in.

Without the app, on a new server: clone the backup repository into the data folder with `git clone -c core.symlinks=false …` and start Markton.

## Encrypted notes

How to use them is described [above](#encrypted-notes). What the encryption protects, and what it doesn't (including a server you don't trust), is in [SECURITY.md](SECURITY.md). In short: the name, folder, size and dates of an encrypted note stay visible; the text and properties don't. The passphrase needs 12 or more characters, and four or five random words work best: anyone with the encrypted file can try passphrases offline.

Encrypted notes stay out of search, tags, properties, backlinks, views, tasks, the calendar and embeds. They can't be shared or have attachments, and agents only see that they exist (`encrypted: true`). Renaming or moving an encrypted note (or a folder or space with encrypted notes) happens in the app, which re-encrypts each file for its new path.

### File format (version 2)

An encrypted note is still a `.md` text file. The first lines are a readable header (in Portuguese, as the app writes it in any language); the body is the ciphertext in base64:

```text
Nota cifrada pelo Markton, versão 2
Só se abre no Markton, com a frase-passe. Não alteres este ficheiro: qualquer mudança impede que se abra.
cifra: AES-256-GCM
chave: PBKDF2-HMAC-SHA256
iteracoes: 600000
sal: AAECAwQFBgcICQoLDA0ODw==
iv: sLGys7S1tre4ubq7
nota: "Pessoal/Cofre de São João"
contador: 7

e0JmMyn1HKGXH/vHgJjcl/Zy1q+lNG3GvxTbSX5ikK33veKMfUPDL8BHpvTPz3C/YzfraJaueEFV
33H/ztcWIgfaVV7bjkKbImJwkU6R5zloXAIdprScP2StuH3bZ2VXXs31cDaCu2QPvgtYaP5M4aU+
0F3e4RLKI/mIf4Y=
```

(This example opens with the passphrase `correta bateria cavalo agrafo` at the path `Pessoal/Cofre de São João`; it is the test vector.)

- **Key**: 256 bits, derived from the passphrase (UTF-8, NFC-normalised) with PBKDF2-HMAC-SHA256, the `sal` (salt, 16 random bytes) and the `iteracoes` (iterations) of the header: 600,000; fewer are refused.
- **Cipher**: AES-256-GCM over the note's text in UTF-8 (properties included), with the header's `iv` (96 bits, random and **new on every save**).
- **Additional authenticated data (AAD)**: the header without the second line (the warning), in UTF-8, lines joined by `\n` (no trailing `\n`), in this order: the first line, `cifra`, `chave`, `iteracoes`, `sal`, `iv`, `nota` and `contador`, each as `name: value`. When a note is opened, the `nota` that goes into the AAD is **the path of the note being opened**, not the one in the file: a file only opens at the path it was encrypted for.
- **`nota`**: the note's path as Markton shows it (`Folder/Subfolder/Name`, no `.md`), as a JSON string (what `JSON.stringify` gives), in Unicode NFC, case-sensitive.
- **`contador`** (counter): an integer from 1 to 2^53 − 1 that goes up on every save. Each device remembers the highest counter it has seen per note and warns when the server serves an older version.
- **Body**: the ciphertext followed by the 16-byte GCM tag, in base64, in lines of 76 characters.
- Changing the body, `iv`, `sal`, `iteracoes`, `nota` or `contador` makes the note fail to open. A note is only treated as encrypted when the whole file has this format.
- **Version 1** (older files): the first line is `Nota cifrada pelo Markton, versão 1`, there is no `nota` or `contador`, and the AAD is just that first line. It still opens, with a strong warning, and becomes version 2 on the next save.

The code is in `public/js/cifra.js`; the server uses the same file, only to validate headers.

### Decrypting a note without Markton

You don't depend on Markton to read your notes. With the `.md` file (from a backup, for example) and the passphrase, this Node.js script, with no dependencies, prints the text. It reads versions 1 and 2; for version 2 it also says which note the file belongs to and its save number, so you can check it is the file you expected.

```js
// Usage: PASSPHRASE="the passphrase" node decrypt.js "Note.md" > "Note (decrypted).md"
const fs = require('node:fs');
const crypto = require('node:crypto');
const [header, body] = fs.readFileSync(process.argv[2], 'utf8').replace(/\r\n/g, '\n').split('\n\n');
const lines = header.split('\n');
const version = Number((/^Nota cifrada pel[oa] [^,]+, versão ([12])$/.exec(lines[0]) || [])[1] || 0);
if (!version) throw new Error('Not a note encrypted by Markton (version 1 or 2).');
const field = (name) => lines.find((l) => l.startsWith(name + ': ')).slice(name.length + 2);
// AAD: version 1, only the first line; version 2, the first line and the seven fields, in this order (no warning line)
const fields = ['cifra', 'chave', 'iteracoes', 'sal', 'iv', 'nota', 'contador'];
const aad = version === 1 ? lines[0] : [lines[0], ...fields.map((n) => n + ': ' + field(n))].join('\n');
if (version === 2) console.error(`Note "${JSON.parse(field('nota'))}", save no. ${field('contador')}`);
const data = Buffer.from(body.replace(/\s/g, ''), 'base64');
const passphrase = (process.env.PASSPHRASE || '').normalize('NFC');
const key = crypto.pbkdf2Sync(passphrase, Buffer.from(field('sal'), 'base64'), Number(field('iteracoes')), 32, 'sha256');
const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(field('iv'), 'base64'));
d.setAAD(Buffer.from(aad, 'utf8'));
d.setAuthTag(data.subarray(data.length - 16));
// (with the wrong passphrase or a modified file, d.final() throws and no text comes out)
process.stdout.write(Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]));
```

## API and MCP

Both need an **API token**. Create one in **Settings → Integrations**, with a name, a permission (*read only* or *read and write*) and, optionally, a single space. The token (`markton_…`) is shown once; the server only keeps its hash. Tokens never reach the backups, and changing the password revokes them all. A token only reaches notes: not settings, sessions, shares, images or the password.

The full reference (every tool and route, with examples, errors and `curl`) is in the app, under **Settings → Integrations → Documentation**, and `GET /api/v1/openapi.json` describes the REST API in OpenAPI 3.1, for n8n, Postman and similar tools. Both are generated from the same table the server uses to answer requests.

**MCP** (`/mcp`, Streamable HTTP: JSON-RPC over `POST`, JSON responses, no sessions or SSE), for any MCP client that can send an `Authorization` header:

| Tool | What it does | Permission |
| --- | --- | --- |
| `search_notes` | Search titles and text (ignoring accents and case) | read |
| `list_notes` | List notes with their properties; filter by `folder`, `tag` and `properties` | read |
| `read_note` | Read a note: Markdown, tags, properties and `updated` | read |
| `list_tags` | Tags and how many notes have each | read |
| `list_spaces` | The spaces and their note counts | read |
| `backlinks` | Notes that link to a note | read |
| `daily_note` | Read a day's note; with `create: true`, create it from the template | read (create: write) |
| `create_note` | Create a note (never overwrites) | write |
| `update_note` | `mode: "append"` adds to the end; `mode: "replace"` replaces everything and needs `baseUpdated` | write |
| `list_tasks` | Open, done or all tasks, with due dates and overdue flags; filter by `tag`, `folder`, `from` and `to` | read |
| `complete_task` | Tick (or untick) a task, identified by `path`, `line` and `text` from `list_tasks` | write |
| `move_to_trash` | Move a note to the trash | write |

With a read-only token, the write tools don't appear. Every operation takes an optional `space`; without it, it works on the main space. Paths are relative to the space.

**REST** (`/api/v1`), with `Authorization: Bearer <token>`; a note's path goes URL-encoded in one segment (`Projects/Plan` → `Projects%2FPlan`) and the space in `?space=`:

| Request | What it does |
| --- | --- |
| `GET /api/v1` | Check the token: name and permission |
| `GET /api/v1/notes?folder=&tag=&property=key:value` | List notes |
| `POST /api/v1/notes` `{ path, content }` | Create a note (`409` if it exists) |
| `GET /api/v1/notes/{path}` | Read a note |
| `PUT /api/v1/notes/{path}` `{ content, baseUpdated }` | Replace a note (`409` if it changed since `baseUpdated`) |
| `POST /api/v1/notes/{path}/append` `{ content }` | Append to a note |
| `DELETE /api/v1/notes/{path}` | Move to the trash |
| `GET /api/v1/notes/{path}/backlinks` | Backlinks |
| `GET /api/v1/search?q=` | Search |
| `GET /api/v1/tags` · `GET /api/v1/spaces` | Tags · spaces |
| `GET /api/v1/daily?date=YYYY-MM-DD` · `POST /api/v1/daily` | Read · create a daily note |
| `GET /api/v1/tasks?status=&from=&to=` · `POST /api/v1/tasks/complete` | List · complete tasks |

```sh
curl -H "Authorization: Bearer $TOKEN" "https://notes.example.com/api/v1/search?q=budget"
curl -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"content":"- call the supplier"}' "https://notes.example.com/api/v1/notes/Plan/append?space=Work"
```

Rules for writes: replacing needs the `updated` you read (`baseUpdated`), so an agent never overwrites a change it hasn't seen; every replace keeps the previous version in the history; deleting only moves to the trash; encrypted notes can't be read or written (`409`); notes are limited to 5 MB. Each token is limited to 120 requests and 20 MB per minute (`429` with `Retry-After`), and wrong tokens count as failed sign-ins: five in 15 minutes lock the API for that network. The API and MCP are off with `ALLOW_NO_AUTH=true`.

## Updating

- **Docker**: `docker pull ghcr.io/rjvc/markton:latest` and re-create the container (with Compose: `docker compose pull && docker compose up -d`). The data in the volume is kept.
- **From source**: `git pull` and restart `npm start`.
- **Coolify**: *Redeploy*.

Releases are tagged `vX.Y.Z`; pin a tag instead of `latest` if you prefer to update on your own schedule. Read the release notes before a major version.

## Security

- Sessions are server-side, in an `HttpOnly`, `SameSite=Strict` cookie (`Secure` and `__Host-` over HTTPS), and last 7 days; you can list and end them in **Settings → Sessions**.
- Optional two-step verification with TOTP and passkeys (WebAuthn), with recovery codes; security settings always ask for the password.
- Sign-in is rate-limited per network and globally, with a random delay on each failure.
- Without an account, the server only opens the setup wizard, which needs the one-time setup code from the server log (60 random bits, valid for 1 hour, compared in constant time, limited per network and to 10 wrong attempts per code). The account can be created only once, even with simultaneous requests.
- Changes are only accepted from the same origin, with a strict Content-Security-Policy (no inline scripts or `eval`), HSTS over HTTPS, and HTML in notes sanitised with DOMPurify.
- The app loads nothing from other sites. Images from other sites in your notes load only if you allow it (**Settings → Editor and reading → Images from other sites**: always, ask, or never).
- Encrypted notes are encrypted and decrypted only in the browser.

To report a vulnerability, please don't open a public issue: see [SECURITY.md](SECURITY.md), which also has the threat model for encrypted notes.

## Contributing

Bug reports and ideas are welcome. Please open an issue before starting work on a new feature. How to run the app and the tests, and the project's conventions, are in [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). The libraries and fonts bundled in `public/vendor` (markdown-it, KaTeX, Mermaid, highlight.js, DOMPurify, CodeMirror, qrcode-generator, Source Serif 4, JetBrains Mono) keep their own licenses: see [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
