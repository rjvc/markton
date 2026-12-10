'use strict';
// Dados de demonstração das capturas do README (npm run screenshots): neutros e em inglês, como a interface das
// capturas. São escritos diretamente numa pasta de dados vazia, com datas fixas, para as imagens saírem iguais em
// cada execução. «Hoje», para a app e para estas notas, é NOW.

const NOW = Date.UTC(2026, 10, 12, 10, 30); // quinta-feira, 12 de novembro de 2026, 10:30 (UTC)
const MIN = 60 * 1000;
const H = 60 * MIN;
const D = 24 * H;

// A frase-passe da nota cifrada (só existe para a demonstração)
const PASSPHRASE = 'orbit maple lantern quietly';

// path (sem .md) → { content, age } (há quanto tempo foi alterada, em ms)
const notes = {
  /* ---------- Espaço principal: Personal ---------- */
  'Journal/2026-11-09': { age: 3 * D + 2 * H, content: `# Monday, 9 November 2026

## Plan
- [x] Book the plumber for the kitchen 📅 2026-11-09
- [x] Return the library books

## Notes
Started reading [[Walden]] again. Long walk by the river after work.
` },
  'Journal/2026-11-10': { age: 2 * D + 1 * H, content: `# Tuesday, 10 November 2026

## Plan
- [x] Send the photos to Mum
- [ ] Renew the car insurance 📅 2026-11-10

## Notes
Measured the beds for the [[Garden plan]]. The north side gets almost no sun in winter.
` },
  'Journal/2026-11-11': { age: 1 * D + 3 * H, content: `# Wednesday, 11 November 2026

## Plan
- [x] Water the seedlings
- [x] Call the bank about the card

## Notes
Tried the [[Lemon pasta]] with less cream: better.
` },
  'Journal/2026-11-12': { age: 40 * MIN, content: `# Thursday, 12 November 2026

## Plan
- [ ] Phone the garden centre about deliveries 📅 2026-11-12
- [ ] Pick up the parcel at the post office 📅 2026-11-12
- [x] Morning run

## Notes
Quiet morning. Ideas for the weekend in [[Ideas]].
` },
  'Templates/Daily note': { age: 30 * D, content: `# {{day}}

## Plan
- [ ] {{cursor}}

## Notes
` },
  'Home/Garden plan': { age: 3 * H, content: `---
status: active
budget: 450
started: 2026-10-03
tags: [garden, spring]
---
# Garden plan

Two raised beds on the south side, herbs by the kitchen door, and a compost corner behind the shed.

## To do
- [ ] Order the raised bed timber 📅 2026-11-12
- [ ] Buy compost and topsoil 📅 2026-11-14
- [ ] Plant garlic before the frost 📅 2026-11-17
- [ ] Prune the apple tree 📅 2026-12-05
- [x] Measure the beds 📅 2026-11-10

## Layout

| Bed | Size | Plants |
| --- | --- | --- |
| South 1 | 2.4 × 1.2 m | Tomatoes, basil |
| South 2 | 2.4 × 1.2 m | Beans, courgettes |
| Kitchen door | 1.0 × 0.6 m | Thyme, parsley, chives |
` },
  'Home/Kitchen renovation': { age: 5 * D, content: `---
status: planning
budget: 6200
tags: [home]
---
# Kitchen renovation

> [!note] Measurements
> The wall is 3.4 m long, and the window sill sits 95 cm above the floor.

- [ ] Get three quotes for the worktop 📅 2026-11-20
- [ ] Choose the tiles
- [x] Book the plumber 📅 2026-11-09

> [!tip] Tiles
> Order 10% more than you need: cuts and breakage add up.

> [!warning] Before the plumber comes
> Turn the water off at the main and empty the cupboard under the sink.

> [!success] Done
> The old units are sold, and the sink is going to the shed.
` },
  'Recipes/Lemon pasta': { age: 1 * D + 2 * H, content: `---
serves: 2
time: 20 min
tags: [recipe, quick]
---
# Lemon pasta

1. Cook 200 g of spaghetti in salted water.
2. Warm butter, lemon zest and black pepper in a pan.
3. Toss the pasta with the sauce, a splash of pasta water and grated parmesan.

> Less cream, more lemon. Finish with basil from the garden.
` },
  'Ideas': { age: 6 * H, content: `# Ideas

- Weekend: cycle to the lighthouse and back #weekend
- Make a shelf for the seed trays #garden
- Photo book of the summer trip
- Learn to sharpen kitchen knives properly
` },
  'Weekend trip': { age: 20 * MIN, content: `# Weekend trip

Two days on the coast, leaving on Saturday morning.
` },
  'Reading list': { age: 2 * D, content: `---
tags: [books]
---
# Reading list

What I'm reading, and what's next. The table updates itself from the properties of each note in *Books*.

\`\`\`vista
from: folder "Books"
sort: rating desc
columns: name, author, status, rating, finished
\`\`\`

## Finished this year

\`\`\`vista
from: folder "Books"
where: finished >= 2026-01-01
sort: finished desc
type: list
\`\`\`
` },
  'Books/Walden': { age: 3 * D, content: `---
author: Henry David Thoreau
status: reading
rating: 4
tags: [books, essays]
---
# Walden

> I went to the woods because I wished to live deliberately.
` },
  'Books/Middlemarch': { age: 20 * D, content: `---
author: George Eliot
status: finished
rating: 5
finished: 2026-10-18
tags: [books, novel]
---
# Middlemarch
` },
  'Books/Frankenstein': { age: 40 * D, content: `---
author: Mary Shelley
status: finished
rating: 4
finished: 2026-09-02
tags: [books, novel]
---
# Frankenstein
` },
  'Books/The Odyssey': { age: 12 * D, content: `---
author: Homer
status: to read
tags: [books, classics]
---
# The Odyssey
` },
  'Books/Moby-Dick': { age: 15 * D, content: `---
author: Herman Melville
status: to read
tags: [books, novel]
---
# Moby-Dick
` },

  /* ---------- Espaço Work ---------- */
  'Work/Projects': { age: 4 * H, content: `# Projects

\`\`\`vista
from: folder "Projects"
where: status != done
sort: due
columns: name, status, owner, due
\`\`\`
` },
  'Work/Projects/Website relaunch': { age: 25 * MIN, content: `---
status: active
owner: Sam
due: 2026-12-04
tags: [web, q4]
---
# Website relaunch

New site with the refreshed brand, a faster checkout and the help centre moved in. Decisions are logged in [[2026-11-10 Weekly sync]].

> [!warning] Content freeze
> No copy changes after 20 November without Priya's OK.

## Milestones

| Milestone | Owner | Date |
| --- | --- | --- |
| Content freeze | Priya | 2026-11-20 |
| Launch to 10% of visitors | Sam | 2026-11-27 |
| Full launch | Sam | 2026-12-04 |

## Tasks
- [x] Agree on the page list 📅 2026-11-05
- [ ] Review the new navigation 📅 2026-11-11
- [ ] Sign off the checkout copy 📅 2026-11-12
- [ ] Set up redirects for the old pages 📅 2026-11-16
- [ ] Load test the checkout 📅 2026-11-24

## Release flow

\`\`\`mermaid
flowchart LR
  A[Draft] --> B[Review]
  B --> C[Staging]
  C --> D[10% of visitors]
  D --> E[Everyone]
\`\`\`

Performance budget: pages must load in under $1.5\\,\\text{s}$ on a mid-range phone.
` },
  'Work/Projects/Mobile app': { age: 2 * D, content: `---
status: active
owner: Priya
due: 2027-01-29
tags: [mobile]
---
# Mobile app

- [ ] Write the release notes for 2.4 📅 2026-11-13
- [ ] Test offline mode on older phones 📅 2026-11-18
` },
  'Work/Projects/Customer portal': { age: 6 * D, content: `---
status: planning
owner: Alex
due: 2027-03-01
tags: [portal]
---
# Customer portal

- [ ] Interview five customers 📅 2026-11-19
` },
  'Work/Projects/Office move': { age: 30 * D, content: `---
status: done
owner: Alex
due: 2026-10-01
---
# Office move
` },
  'Work/Meetings/2026-11-10 Weekly sync': { age: 2 * D, content: `# Weekly sync, 10 November

Present: Sam, Priya, Alex

- [[Website relaunch]]: content freeze moves to 20 November.
- [[Mobile app]]: 2.4 goes to beta testers on Friday.
- [ ] Sam: share the launch checklist 📅 2026-11-13
` },
  'Work/Meetings/2026-11-12 Design review': { age: 1 * H, content: `# Design review, 12 November

Feedback on the [[Website relaunch]] navigation:

- The search box should be visible on every page.
- Keep the footer links short.
` },
  'Work/Team handbook': { age: 9 * D, content: `# Team handbook

## How we work
- Plans and decisions live in notes, not in chat.
- Every project note has a **status**, an **owner** and a **due** date.

## Links
- [[Projects]]
- [[2026-11-10 Weekly sync]]
` }
};

// Versões antigas (histórico): path → [{ age, content }], da mais antiga para a mais recente
const history = {
  'Work/Projects/Website relaunch': [
    { age: 3 * D, content: notes['Work/Projects/Website relaunch'].content
      .replace('Content freeze | Priya | 2026-11-20', 'Content freeze | Priya | 2026-11-13')
      .replace('- [ ] Review the new navigation 📅 2026-11-11\n', '')
      .replace('- [ ] Load test the checkout 📅 2026-11-24\n', '')
      .replace(', a faster checkout and the help centre moved in', ' and a faster checkout') },
    { age: 1 * D, content: notes['Work/Projects/Website relaunch'].content
      .replace('- [ ] Load test the checkout 📅 2026-11-24\n', '') }
  ]
};

// A nota cifrada (o texto só existe aqui; no disco fica cifrada)
const encrypted = {
  path: 'Private/Recovery codes',
  age: 8 * D,
  text: '# Recovery codes\n\nKeep these somewhere safe.\n'
};

const config = {
  modelos: 'Templates',
  diario: 'Journal',
  espacos: ['Work'],
  // as cores das pastas (Color, no menu ⋯ da pasta) ficam na configuração de cada espaço
  espacosInfo: { Work: { id: 'e0123456789abcdef', cor: 'azul', diario: 'Journal', modelos: 'Templates', cores: { Projects: 'azul', Meetings: 'ambar' } } },
  principal: { cores: { Home: 'verde', Books: 'violeta', Recipes: 'ambar' } }
};

const favorites = ['Home/Garden plan', 'Work/Projects/Website relaunch', 'Work/Team handbook'];

// Uma ligação pública com um id fixo (o servidor gera-os ao acaso), sem validade
const shares = { 'demo-share-link-0123456789abcdef': { path: 'Recipes/Lemon pasta', created: NOW - 2 * D, exp: null } };

module.exports = { NOW, MIN, H, D, PASSPHRASE, notes, history, encrypted, config, favorites, shares };
