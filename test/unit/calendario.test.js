'use strict';
// O calendário das notas do dia (public/js/calendario.js): os meses e as semanas (a começar à segunda-feira em
// português e ao domingo em inglês), os anos bissextos, o teclado, que notas são notas do dia, que dias têm tarefas, o
// que se diz de cada dia nas duas línguas e o fuso de quem está a ver. No node a língua por omissão é o inglês: os
// testes da semana à portuguesa passam o primeiro dia (SEG) e o tradutor (PT).
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../public/js/calendario.js');
const T = require('../../public/js/tarefas.js');
const I18N = require('../../public/js/i18n.js');
const PT = I18N.criar('pt-PT');
const EN = I18N.criar('en');
const SEG = PT.primeiroDia; // 1: segunda-feira

const dates = (ym, first = SEG) => C.monthGrid(ym, first).flat().map((c) => c.date);
// Corre `fn` com o relógio noutro fuso (o Node relê TZ a cada mudança)
function inZone(tz, fn) {
  const before = process.env.TZ;
  process.env.TZ = tz;
  try { return fn(); } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
}

test('meses: seis semanas de sete dias, a começar na segunda-feira da semana do dia 1', () => {
  // dezembro de 2026 começa a uma terça-feira: a grelha começa na segunda, 30 de novembro
  const dez = C.monthGrid('2026-12', SEG);
  assert.equal(dez.length, 6);
  assert.ok(dez.every((w) => w.length === 7));
  assert.deepEqual(dez[0].map((c) => [c.date, c.day, c.outside]), [
    ['2026-11-30', 30, true], ['2026-12-01', 1, false], ['2026-12-02', 2, false], ['2026-12-03', 3, false],
    ['2026-12-04', 4, false], ['2026-12-05', 5, false], ['2026-12-06', 6, false]
  ]);
  assert.equal(dez[5][6].date, '2027-01-10');
  assert.deepEqual(dez.flat().filter((c) => !c.outside).map((c) => c.day), Array.from({ length: 31 }, (_, i) => i + 1));

  // um mês que começa à segunda-feira não tem dias do mês anterior (fevereiro de 2021: quatro semanas certas)
  assert.equal(dates('2021-02')[0], '2021-02-01');
  assert.equal(dates('2021-02')[27], '2021-02-28');
  assert.equal(dates('2021-02')[41], '2021-03-14');
  // um mês que começa ao domingo tem o dia 1 no fim da primeira semana (novembro de 2026)
  assert.deepEqual([dates('2026-11')[0], dates('2026-11')[6]], ['2026-10-26', '2026-11-01']);
  // 31 dias a começar ao domingo: precisa das seis semanas (março de 2026)
  assert.equal(dates('2026-03')[6], '2026-03-01');
  assert.equal(dates('2026-03')[36], '2026-03-31');
});

test('semanas: a primeira coluna é sempre segunda-feira e os dias são seguidos, em qualquer mês', () => {
  for (let ym = '1999-11'; ym <= '2032-02'; ym = C.addMonths(ym, 1)) {
    const all = dates(ym);
    assert.equal(all.length, 42);
    assert.equal(new Date(all[0] + 'T12:00:00Z').getUTCDay(), 1, `${ym} começa à segunda`);
    for (let i = 1; i < all.length; i++) assert.equal(T.diffDays(all[i - 1], all[i]), 1, `${ym}: dias seguidos`);
    // o dia 1 está na primeira semana e o último dia do mês está à vista
    assert.ok(all.slice(0, 7).includes(`${ym}-01`));
    assert.ok(all.includes(C.dayIn(ym, 31)));
    for (const [i, d] of all.entries()) assert.equal(C.weekday(d, SEG), i % 7);
  }
  assert.deepEqual(C.columns(PT).map((c) => c.short), ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom']);
  assert.deepEqual(C.columns(PT).map((c) => c.narrow), ['S', 'T', 'Q', 'Q', 'S', 'S', 'D']);
  assert.deepEqual([C.columns(PT)[0].long, C.columns(PT)[6].long], ['segunda-feira', 'domingo']);
  assert.equal(C.weekday('2026-12-07', SEG), 0); // segunda-feira
  assert.equal(C.weekday('2026-12-08', SEG), 1);
  assert.equal(C.weekday('2026-12-13', SEG), 6); // domingo
});

test('em inglês a semana começa ao domingo: grelha, colunas, Home e End', () => {
  assert.equal(EN.primeiroDia, 0);
  assert.equal(C.monthGrid('2026-12').length, 6, 'no node, por omissão, a língua é o inglês');
  // dezembro de 2026 começa a uma terça-feira: a grelha começa no domingo, 29 de novembro
  assert.deepEqual(C.monthGrid('2026-12', 0)[0].map((c) => c.date), ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);
  assert.deepEqual(dates('2026-12', 0), dates('2026-12', EN.primeiroDia));
  // novembro de 2026 começa ao domingo: sem dias do mês anterior
  assert.equal(dates('2026-11', 0)[0], '2026-11-01');
  for (let ym = '2025-01'; ym <= '2028-12'; ym = C.addMonths(ym, 1)) {
    const all = dates(ym, 0);
    assert.equal(new Date(all[0] + 'T12:00:00Z').getUTCDay(), 0, `${ym} começa ao domingo`);
    assert.ok(all.slice(0, 7).includes(`${ym}-01`));
    for (const [i, d] of all.entries()) assert.equal(C.weekday(d, 0), i % 7);
  }
  assert.deepEqual(C.columns(EN).map((c) => c.short), ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
  assert.deepEqual(C.columns(EN).map((c) => c.narrow), ['S', 'M', 'T', 'W', 'T', 'F', 'S']);
  assert.equal(C.columns(EN)[0].long, 'Sunday');
  assert.equal(C.weekday('2026-12-13', 0), 0); // domingo
  assert.equal(C.weekday('2026-12-12', 0), 6); // sábado
  // a semana vai de domingo a sábado
  assert.equal(C.moveDay('2026-12-10', 'Home', 0), '2026-12-06');
  assert.equal(C.moveDay('2026-12-10', 'End', 0), '2026-12-12');
  assert.equal(C.moveDay('2026-12-06', 'Home', 0), '2026-12-06');
  assert.equal(C.moveDay('2026-12-10', 'ArrowDown', 0), '2026-12-17');
});

test('meses: anterior e seguinte passam de ano; o nome é o de cá', () => {
  assert.equal(C.addMonths('2026-12', 1), '2027-01');
  assert.equal(C.addMonths('2026-01', -1), '2025-12');
  assert.equal(C.addMonths('2026-06', 0), '2026-06');
  assert.equal(C.addMonths('2026-11', 14), '2028-01');
  assert.equal(C.addMonths('2026-01', -25), '2023-12');
  assert.equal(C.monthOf('2026-12-08'), '2026-12');
  assert.equal(C.monthLabel('2026-12', PT), 'dezembro de 2026');
  assert.equal(C.monthLabel('2027-03', PT), 'março de 2027');
  assert.equal(C.monthLabel('2026-12', EN), 'December 2026');
  assert.equal(C.monthLabel('2027-03'), 'March 2027');
});

test('anos bissextos: fevereiro tem 29 dias de quatro em quatro anos, menos nos séculos que não se dividem por 400', () => {
  assert.equal(C.daysInMonth('2024-02'), 29);
  assert.equal(C.daysInMonth('2025-02'), 28);
  assert.equal(C.daysInMonth('2028-02'), 29);
  assert.equal(C.daysInMonth('2000-02'), 29);
  assert.equal(C.daysInMonth('1900-02'), 28);
  assert.equal(C.daysInMonth('2100-02'), 28);
  assert.deepEqual(['01', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'].map((m) => C.daysInMonth('2026-' + m)), [31, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]);
  // na grelha: o 29 existe em 2024 e não em 2025
  assert.ok(dates('2024-02').includes('2024-02-29'));
  assert.equal(C.monthGrid('2024-02', SEG).flat().find((c) => c.date === '2024-02-29').outside, false);
  assert.ok(!dates('2025-02').includes('2025-02-29'));
  assert.equal(C.monthGrid('2025-02', SEG).flat().filter((c) => !c.outside).length, 28);
  // com as setas: de 28 de fevereiro para a frente
  assert.equal(C.moveDay('2024-02-28', 'ArrowRight'), '2024-02-29');
  assert.equal(C.moveDay('2024-02-29', 'ArrowRight'), '2024-03-01');
  assert.equal(C.moveDay('2025-02-28', 'ArrowRight'), '2025-03-01');
  assert.equal(C.moveDay('2024-03-01', 'ArrowLeft'), '2024-02-29');
  // mês anterior e seguinte: 31 (ou 29) fica no último dia do mês de destino
  assert.equal(C.moveDay('2024-01-31', 'PageDown'), '2024-02-29');
  assert.equal(C.moveDay('2025-01-31', 'PageDown'), '2025-02-28');
  assert.equal(C.moveDay('2024-03-31', 'PageUp'), '2024-02-29');
  assert.equal(C.moveDay('2024-02-29', 'PageDown'), '2024-03-29');
  assert.equal(C.dayIn('2025-02', 31), '2025-02-28');
});

test('teclado: setas entre dias e semanas, Home e End na semana, PageUp e PageDown entre meses', () => {
  assert.equal(C.moveDay('2026-12-08', 'ArrowLeft'), '2026-12-07');
  assert.equal(C.moveDay('2026-12-08', 'ArrowRight'), '2026-12-09');
  assert.equal(C.moveDay('2026-12-08', 'ArrowUp'), '2026-12-01');
  assert.equal(C.moveDay('2026-12-08', 'ArrowDown'), '2026-12-15');
  // passam de mês e de ano
  assert.equal(C.moveDay('2026-12-01', 'ArrowLeft'), '2026-11-30');
  assert.equal(C.moveDay('2026-12-29', 'ArrowDown'), '2027-01-05');
  assert.equal(C.moveDay('2027-01-01', 'ArrowUp'), '2026-12-25');
  assert.equal(C.moveDay('2026-12-31', 'ArrowRight'), '2027-01-01');
  // a semana vai de segunda a domingo
  assert.equal(C.moveDay('2026-12-10', 'Home', SEG), '2026-12-07');
  assert.equal(C.moveDay('2026-12-10', 'End', SEG), '2026-12-13');
  assert.equal(C.moveDay('2026-12-07', 'Home', SEG), '2026-12-07');
  assert.equal(C.moveDay('2026-12-13', 'End', SEG), '2026-12-13');
  assert.equal(C.moveDay('2026-12-08', 'PageUp'), '2026-11-08');
  assert.equal(C.moveDay('2026-12-08', 'PageDown'), '2027-01-08');
  for (const key of ['Enter', ' ', 'Tab', 'a', 'Escape']) assert.equal(C.moveDay('2026-12-08', key), null);
});

test('notas do dia: as da pasta do diário com uma data como nome', () => {
  const docs = ['Diário/2026-12-08', 'Diário/2026-12-01', 'Diário/Ideias', 'Diário/2026-02-30', 'Diário/2026-12-8', 'Diário/2026/2026-12-07',
    'Outra/2026-12-05', '2026-12-04', 'diário/2026-11-30'].map((path) => ({ path }));
  assert.deepEqual([...C.dailyNotes(docs, 'Diário')], [['2026-12-08', 'Diário/2026-12-08'], ['2026-12-01', 'Diário/2026-12-01'], ['2026-11-30', 'diário/2026-11-30']]);
  // outra pasta (Definições → Modelos e diário), com subpastas, e sem pasta nenhuma
  assert.deepEqual([...C.dailyNotes(docs, 'Outra')], [['2026-12-05', 'Outra/2026-12-05']]);
  assert.deepEqual([...C.dailyNotes(docs, 'Diário/2026')], [['2026-12-07', 'Diário/2026/2026-12-07']]);
  assert.deepEqual([...C.dailyNotes(docs, '')], [['2026-12-04', '2026-12-04']]);
  assert.deepEqual([...C.dailyNotes([], 'Diário')], []);

  assert.equal(C.dayOfNote('Diário/2026-12-08', 'Diário'), '2026-12-08');
  assert.equal(C.dayOfNote('DIÁRIO/2026-12-08', 'diário'), '2026-12-08'); // como o Alt+H, sem distinguir maiúsculas
  assert.equal(C.dayOfNote('Diário/2026-12-08', '/Diário/'), '2026-12-08');
  assert.equal(C.dayOfNote('Diário/2026-12-08', 'Notas'), null);
  assert.equal(C.dayOfNote('Diário/Ideias', 'Diário'), null);
  assert.equal(C.dayOfNote('Diário/2025-02-29', 'Diário'), null); // 2025 não é bissexto
  assert.equal(C.dayOfNote('Diário/2024-02-29', 'Diário'), '2024-02-29');
  assert.equal(C.dayOfNote('Diário/sub/2026-12-08', 'Diário'), null);
  assert.equal(C.dayOfNote(null, 'Diário'), null);
});

test('tarefas: os dias com tarefas por fazer, lidas com o parser das tarefas; as de dias passados estão atrasadas', () => {
  const md = [
    '- [ ] atrasada @2026-12-05',
    '- [ ] outra atrasada 📅 2026-12-05',
    '- [x] feita a tempo @2026-12-06',
    '- [ ] para hoje @2026-12-08',
    '- [ ] sem data',
    '- [ ] futura @2026-12-20',
    '- [x] futura já feita @2026-12-20',
    '```',
    '- [ ] num bloco de código @2026-12-21',
    '```'
  ].join('\n');
  const days = C.taskDays(T.parseTasks(md), '2026-12-08');
  assert.deepEqual([...days], [
    ['2026-12-05', { open: 2, overdue: true }],
    ['2026-12-08', { open: 1, overdue: false }], // hoje ainda não está atrasada
    ['2026-12-20', { open: 1, overdue: false }]
  ]);
  // no dia seguinte, a de hoje passa a atrasada
  assert.deepEqual(C.taskDays(T.parseTasks(md), '2026-12-09').get('2026-12-08'), { open: 1, overdue: true });
  assert.deepEqual([...C.taskDays(null, '2026-12-08')], []);
  assert.deepEqual([...C.taskDays([{ done: false, due: '2026-02-30' }, { done: false, due: null }], '2026-12-08')], []);
});

test('o que se diz de um dia: se tem nota do dia e quantas tarefas tem', () => {
  const today = '2026-12-08';
  const tr = PT;
  assert.equal(C.tipText('2026-12-08', { today, note: true, open: 1, tr }), 'ter, 8 dez (hoje) · com nota do dia · 1 tarefa por fazer');
  assert.equal(C.tipText('2026-12-12', { today, note: false, open: 2, tr }), 'sáb, 12 dez · sem nota do dia · 2 tarefas por fazer');
  assert.equal(C.tipText('2026-12-05', { today, note: true, open: 0, tr }), 'sáb, 5 dez · com nota do dia · sem tarefas');
  assert.equal(C.tipText('2026-12-06', { today, note: false, open: 1, tr }), 'dom, 6 dez · sem nota do dia · 1 tarefa atrasada');
  assert.equal(C.tipText('2026-12-06', { today, note: false, open: 3, tr }), 'dom, 6 dez · sem nota do dia · 3 tarefas atrasadas');
  // noutro ano, o ano aparece
  assert.equal(C.tipText('2027-01-05', { today, tr }), 'ter, 5 jan 2027 · sem nota do dia · sem tarefas');
  assert.equal(C.ariaText('2026-12-08', { today, note: true, open: 2, tr }), 'terça-feira, 8 de dezembro de 2026, hoje, com nota do dia, 2 tarefas por fazer');
  assert.equal(C.ariaText('2024-02-29', { today, tr }), 'quinta-feira, 29 de fevereiro de 2024, sem nota do dia, sem tarefas');
});

test('o que se diz de um dia, em inglês', () => {
  const today = '2026-12-08';
  assert.equal(C.tipText('2026-12-08', { today, note: true, open: 1 }), 'Tue, Dec 8 (today) · daily note · 1 open task');
  assert.equal(C.tipText('2026-12-12', { today, open: 2, tr: EN }), 'Sat, Dec 12 · no daily note · 2 open tasks');
  assert.equal(C.tipText('2026-12-06', { today, open: 1, tr: EN }), 'Sun, Dec 6 · no daily note · 1 overdue task');
  assert.equal(C.tipText('2026-12-06', { today, open: 3, tr: EN }), 'Sun, Dec 6 · no daily note · 3 overdue tasks');
  assert.equal(C.tipText('2027-01-05', { today, tr: EN }), 'Tue, Jan 5, 2027 · no daily note · no tasks');
  assert.equal(C.ariaText('2026-12-08', { today, note: true, open: 2, tr: EN }), 'Tuesday, December 8, 2026, today, daily note, 2 open tasks');
  assert.equal(C.ariaText('2024-02-29', { today, tr: EN }), 'Thursday, February 29, 2024, no daily note, no tasks');
});

test('fuso: «hoje» é o dia no relógio de quem vê, e o mês desse dia', () => {
  const instant = new Date('2026-12-31T23:30:00Z');
  // no mesmo instante, é dia 1 de janeiro nas ilhas Line e ainda 31 de dezembro em Lisboa e na Samoa Americana
  assert.equal(inZone('Pacific/Kiritimati', () => T.isoDate(instant)), '2027-01-01');
  assert.equal(inZone('Europe/Lisbon', () => T.isoDate(instant)), '2026-12-31');
  assert.equal(inZone('Pacific/Pago_Pago', () => T.isoDate(instant)), '2026-12-31');
  assert.equal(inZone('Pacific/Kiritimati', () => C.monthOf(T.isoDate(instant))), '2027-01');
  assert.equal(inZone('Pacific/Pago_Pago', () => C.monthOf(T.isoDate(instant))), '2026-12');
  // a tarefa de dia 31 só está atrasada para quem já está em dia 1
  const tasks = [{ done: false, due: '2026-12-31' }];
  assert.equal(inZone('Pacific/Kiritimati', () => C.taskDays(tasks, T.isoDate(instant)).get('2026-12-31').overdue), true);
  assert.equal(inZone('Europe/Lisbon', () => C.taskDays(tasks, T.isoDate(instant)).get('2026-12-31').overdue), false);
});

test('fuso: o calendário é o mesmo em qualquer fuso, mesmo nos dias em que a hora muda', () => {
  const utc = { grid: JSON.stringify(C.monthGrid('2026-03', SEG)), oct: JSON.stringify(C.monthGrid('2026-10', SEG)), move: C.moveDay('2026-03-07', 'ArrowRight') };
  // Em Havana, a meia-noite de 8 de março de 2026 não existe (a hora muda às 00:00): contas com a hora local
  // repetiam ou saltavam esse dia. Lisboa muda a 29 de março e a 25 de outubro.
  for (const tz of ['America/Havana', 'Europe/Lisbon', 'Atlantic/Azores', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Kathmandu', 'Australia/Lord_Howe']) {
    inZone(tz, () => {
      assert.equal(JSON.stringify(C.monthGrid('2026-03', SEG)), utc.grid, tz);
      assert.equal(JSON.stringify(C.monthGrid('2026-10', SEG)), utc.oct, tz);
      assert.equal(C.moveDay('2026-03-07', 'ArrowRight'), utc.move, tz);
      assert.equal(C.moveDay('2026-03-08', 'ArrowRight'), '2026-03-09', tz);
      assert.equal(C.moveDay('2026-03-29', 'ArrowDown'), '2026-04-05', tz);
      assert.equal(C.moveDay('2026-10-25', 'ArrowRight'), '2026-10-26', tz);
      assert.equal(C.weekday('2026-03-08', SEG), 6, tz);
      assert.equal(C.weekday('2026-03-08', 0), 0, tz);
      assert.equal(new Set(C.monthGrid('2026-03', 0).flat().map((c) => c.date)).size, 42, tz);
    });
  }
  assert.equal(utc.move, '2026-03-08');
});
