# Contributing to Markton

Thanks for helping. Bug reports, ideas and pull requests are welcome.

## Propose a feature: open an issue first

Before writing code for a new feature, open an issue (there is an *Idea* template) and describe the problem it solves. Markton tries to stay small, so it's worth agreeing on the shape of a feature before anyone builds it. Bug fixes can go straight to a pull request; please say how to reproduce the bug. Security problems go through private reporting, never a public issue: see [SECURITY.md](SECURITY.md).

## Run the app from source

You need Node.js 22.9 or newer (and `git`, only for the automatic backup).

```sh
git clone https://github.com/rjvc/markton.git
cd markton
npm ci                  # development tools only; the server itself has no dependencies
cp .env.example .env    # set AUTH_USER and AUTH_PASS (12+ characters)
npm start               # http://localhost:3000, notes in ./data
```

## Test

```sh
npm run lint                      # every .js file must parse
npm test                          # unit and integration tests (node:test)
npx playwright install chromium   # once (on Linux: --with-deps chromium)
npm run test:e2e                  # end-to-end tests (Playwright, Chromium)
```

The tests start their own servers on temporary data folders, so they need no `.env`. Run all three before opening a pull request, and add a test for each fix or feature. If you change the UI, refresh the README screenshots with `npm run screenshots` (it needs port 4317 free): it seeds demo data from `scripts/screenshots/demo.js` and writes `.github/assets/`.

## Rules

- **No production dependencies.** `package.json` only has `devDependencies` (Playwright, and the tools that build `public/vendor`). The server uses Node's standard library; browser libraries are bundled in `public/vendor` (`npm run vendor` rebuilds them from the pinned versions, `npm run vendor:check` checks them).
- **The code and its comments are in Portuguese** in this release; follow the style of the file you are editing. Interface texts live in `public/i18n/en.js` and `public/i18n/pt-PT.js`, with the same keys; a new text goes into both.
- Keep pull requests to one feature or fix, with a clear description of what changed and how you tested it.

By contributing, you agree that your contribution is licensed under the [MIT License](LICENSE).
