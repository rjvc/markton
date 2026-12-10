/* Markton: o calendário das notas do dia. Um mês de cada vez, com a semana a começar no primeiro dia da semana da
 * língua (MarktonI18n.primeiroDia: segunda-feira em português, domingo em inglês): marca hoje,
 * os dias que têm nota do dia e os dias com tarefas por fazer (as atrasadas com outra marca). Escolher um dia abre
 * a nota desse dia, ou cria-a (quem cria é a app, com o modelo «Nota do dia», como o Alt+H).
 *
 * Aparece na página de início, no painel «Sobre esta nota» (quando a nota aberta é uma nota do dia) e num diálogo
 * (o comando «Calendário das notas do dia» e o botão da lista de documentos, que no telemóvel é a gaveta).
 *
 * As contas com dias são as de js/tarefas.js: um dia é um texto AAAA-MM-DD, sem hora nem fuso, e as contas fazem-se
 * em UTC, onde todos os dias têm 24 horas. «Hoje» é o dia no relógio de quem está a ver (isoDate).
 * O mesmo ficheiro serve o browser (window.MarktonCalendario) e os testes (require): a parte de cima não toca no DOM. */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = node ? factory(require('./tarefas.js'), require('./i18n.js')) : factory(root.MarktonTarefas, root.MarktonI18n);
  if (node) module.exports = api;
  else root.MarktonCalendario = api;
})(typeof self !== 'undefined' ? self : this, (T, I18N) => {
  'use strict';

  /* ---------- Meses e semanas ---------- */

  const pad2 = (n) => String(n).padStart(2, '0');
  const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
  // Os nomes vêm da língua (`tr`: MarktonI18n, ou um tradutor de MarktonI18n.criar). Os dias da semana por ordem do
  // getDay (0 = domingo); os curtos ("ter", "Tue") vêm do dicionário, os outros do Intl.
  const monthsShort = (tr) => tr.meses('short').map((m) => m.replace(/\.$/, ''));
  const daysShort = (tr) => tr.t('calendario.diasCurtos').split(',');
  // Os dias da semana pela ordem das colunas (a começar no primeiro dia da semana da língua):
  // [{ long: 'segunda-feira', short: 'seg', narrow: 'S' }]
  function columns(tr = I18N, first = tr.primeiroDia) {
    const long = tr.diasDaSemana('long');
    const narrow = tr.diasDaSemana('narrow');
    const short = daysShort(tr);
    return Array.from({ length: 7 }, (_, i) => { const d = (first + i) % 7; return { long: long[d], short: short[d], narrow: narrow[d].toUpperCase() }; });
  }
  const WEEKS = 6; // sempre seis semanas: o calendário não muda de altura de um mês para o outro

  // O mês (AAAA-MM) de um dia (AAAA-MM-DD)
  const monthOf = (iso) => iso.slice(0, 7);
  // n meses depois (ou antes, com n negativo)
  function addMonths(ym, n) {
    const m = MONTH_RE.exec(ym);
    const total = Number(m[1]) * 12 + (Number(m[2]) - 1) + n;
    return `${String(Math.floor(total / 12)).padStart(4, '0')}-${pad2((total % 12 + 12) % 12 + 1)}`;
  }
  const leapYear = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  function daysInMonth(ym) {
    const m = MONTH_RE.exec(ym);
    const month = Number(m[2]);
    return month === 2 ? (leapYear(Number(m[1])) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
  }
  // A coluna do dia na semana: 0 = o primeiro dia da semana (`first`, 0 domingo ou 1 segunda) … 6 = o último
  const dayOfWeek = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
  const weekday = (iso, first = I18N.primeiroDia) => (dayOfWeek(iso) - first + 7) % 7;
  // O dia `day` do mês; se o mês não chegar lá (31 em fevereiro), o último
  const dayIn = (ym, day) => `${ym}-${pad2(Math.min(Math.max(1, day), daysInMonth(ym)))}`;

  // As seis semanas à vista num mês: [[{ date, day, outside }] × 7] × 6. Começa no primeiro dia da semana (`first`)
  // da semana do dia 1 e inclui os dias dos meses vizinhos que as completam (`outside`).
  function monthGrid(ym, first = I18N.primeiroDia) {
    const day1 = `${ym}-01`;
    const start = T.addDays(day1, -weekday(day1, first));
    const weeks = [];
    for (let w = 0; w < WEEKS; w++) {
      const week = [];
      for (let i = 0; i < 7; i++) {
        const date = T.addDays(start, w * 7 + i);
        week.push({ date, day: Number(date.slice(8)), outside: monthOf(date) !== ym });
      }
      weeks.push(week);
    }
    return weeks;
  }

  // "dezembro de 2026", "December 2026"
  const monthLabel = (ym, tr = I18N) => { const m = MONTH_RE.exec(ym); return tr.t('calendario.mes', { mes: tr.meses('long')[Number(m[2]) - 1], ano: String(Number(m[1])) }); };

  // Para onde vai o foco com uma tecla: setas (um dia, uma semana), Home e End (o primeiro e o último dia dessa
  // semana), PageUp e PageDown (o mesmo dia do mês anterior e do seguinte). null se a tecla não for de navegação.
  function moveDay(iso, key, first = I18N.primeiroDia) {
    switch (key) {
      case 'ArrowLeft': return T.addDays(iso, -1);
      case 'ArrowRight': return T.addDays(iso, 1);
      case 'ArrowUp': return T.addDays(iso, -7);
      case 'ArrowDown': return T.addDays(iso, 7);
      case 'Home': return T.addDays(iso, -weekday(iso, first));
      case 'End': return T.addDays(iso, 6 - weekday(iso, first));
      case 'PageUp': return dayIn(addMonths(monthOf(iso), -1), Number(iso.slice(8)));
      case 'PageDown': return dayIn(addMonths(monthOf(iso), 1), Number(iso.slice(8)));
      default: return null;
    }
  }

  /* ---------- Notas do dia e tarefas ---------- */

  const cleanFolder = (f) => String(f ?? '').trim().replace(/^\/+|\/+$/g, '').toLowerCase();
  // O dia de uma nota do dia (uma nota da pasta do diário com uma data como nome), ou null se a nota não o for
  function dayOfNote(p, folder) {
    if (typeof p !== 'string') return null;
    const at = p.lastIndexOf('/');
    const name = p.slice(at + 1);
    return p.slice(0, Math.max(0, at)).toLowerCase() === cleanFolder(folder) && T.validDate(name) ? name : null;
  }
  // As notas do dia que existem: Map(dia → caminho). `docs` é a lista de documentos da app ([{ path }]).
  function dailyNotes(docs, folder) {
    const out = new Map();
    for (const d of docs || []) {
      const day = dayOfNote(d.path, folder);
      if (day && !out.has(day)) out.set(day, d.path);
    }
    return out;
  }

  // Os dias com tarefas por fazer: Map(dia → { open, overdue }). As tarefas são as de js/tarefas.js (parseTasks),
  // tal como a página Tarefas as recebe; contam as que têm data e não estão feitas. `overdue`: o dia já passou.
  function taskDays(tasks, today) {
    const out = new Map();
    for (const t of tasks || []) {
      if (!t || t.done || !t.due || !T.validDate(t.due)) continue;
      const e = out.get(t.due) || { open: 0, overdue: t.due < today };
      e.open++;
      out.set(t.due, e);
    }
    return out;
  }

  // O que se diz de um dia, na língua de `tr`: { date: 'ter, 8 dez', long, note: 'com nota do dia', tasks: '2 tarefas por fazer' }
  function describe(iso, { today, note = false, open = 0, tr = I18N } = {}) {
    const { t } = tr;
    const [y, m, d] = iso.split('-').map(Number);
    const p = { semana: daysShort(tr)[dayOfWeek(iso)], dia: d, mes: monthsShort(tr)[m - 1], ano: String(y) };
    const short = t(today && today.slice(0, 4) === iso.slice(0, 4) ? 'calendario.diaCurto' : 'calendario.diaCurtoAno', p);
    const long = t('calendario.diaLongo', { semana: tr.diasDaSemana('long')[dayOfWeek(iso)], data: T.dueLong(iso, tr) });
    const overdue = Boolean(today) && iso < today;
    return {
      date: iso === today ? t('calendario.curtoHoje', { data: short }) : short,
      long: iso === today ? t('calendario.longoHoje', { data: long }) : long,
      note: t(note ? 'calendario.comNota' : 'calendario.semNota'),
      tasks: !open ? t('calendario.semTarefas') : t(overdue ? 'calendario.atrasadas' : 'calendario.porFazer', { n: open })
    };
  }
  const tipText = (iso, info) => { const x = describe(iso, info); return `${x.date} · ${x.note} · ${x.tasks}`; };
  const ariaText = (iso, info) => { const x = describe(iso, info); return `${x.long}, ${x.note}, ${x.tasks}`; };

  /* ---------- O componente ---------- */

  const LONG_PRESS = 500; // ms de toque parado para mostrar o que há num dia, sem o abrir
  const TIP_TIME = 4000; // quanto fica à vista depois de um toque longo

  /**
   * Um calendário. `host`: { el, icon (os ajudantes da app), open(dia) (abre ou cria a nota desse dia) }.
   * Devolve { el, update(dados), show(dia), focus() }.
   * dados: { today, notes: Map(dia → caminho), tasks: [tarefas], selected: o dia da nota aberta (ou null) }.
   */
  function create(host) {
    const { el, icon } = host;
    const id = 'cal' + (++create.seq);
    const st = { month: null, focus: null, today: null, selected: null, notes: new Map(), tasks: new Map(), sig: '', tip: null, pinned: null };

    const label = el('div', { class: 'cal-month', id: id + 'm', 'aria-live': 'polite' });
    const { t } = I18N;
    const prev = el('button', { type: 'button', class: 'icon-btn cal-nav', 'data-cal': 'prev', 'aria-label': t('calendario.anterior'), title: t('calendario.anterior'), onclick: () => go(addMonths(st.month, -1)) }, icon('i-chevron'));
    const next = el('button', { type: 'button', class: 'icon-btn cal-nav', 'data-cal': 'next', 'aria-label': t('calendario.seguinte'), title: t('calendario.seguinte'), onclick: () => go(addMonths(st.month, 1)) }, icon('i-chevron'));
    const todayBtn = el('button', { type: 'button', class: 'link-btn cal-today', 'data-cal': 'today', title: t('calendario.mostrarHoje'), onclick: () => { st.focus = st.today; go(monthOf(st.today), { focus: true }); } }, t('calendario.hoje'));
    const body = el('tbody');
    const grid = el('table', { class: 'cal-grid', role: 'grid', 'aria-labelledby': id + 'm' },
      el('thead', {}, el('tr', {}, columns().map((w) => el('th', { scope: 'col', abbr: w.long, 'aria-label': w.long, text: w.narrow })))),
      body);
    const legend = el('span', { class: 'cal-legend' },
      el('span', {}, el('i', { class: 'cal-mark note' }), t('calendario.legendaNota')),
      el('span', {}, el('i', { class: 'cal-mark tasks' }), t('calendario.legendaTarefas')),
      el('span', {}, el('i', { class: 'cal-mark overdue' }), t('calendario.legendaAtrasadas')));
    const tip = el('span', { class: 'cal-tip', hidden: true });
    // O que os dias dizem aqui já está no nome de cada um (aria-label): para quem ouve, isto seria repetir
    const foot = el('p', { class: 'cal-foot', 'aria-hidden': 'true' }, legend, tip);
    const root = el('div', { class: 'cal', 'data-month': '' },
      el('div', { class: 'cal-head' }, label, todayBtn, prev, next), grid, foot);

    const info = (date) => ({ today: st.today, note: st.notes.has(date), open: (st.tasks.get(date) || {}).open || 0 });
    const dayBtn = (date) => body.querySelector(`button[data-date="${date}"]`);
    const inGrid = () => body.contains(document.activeElement);

    // O dia que recebe o foco ao entrar na grelha com Tab: o último onde se esteve, o da nota aberta, hoje ou o dia 1
    function focusDay() {
      for (const d of [st.focus, st.selected, st.today]) if (d && monthOf(d) === st.month) return d;
      return `${st.month}-01`;
    }

    function render() {
      const weeks = monthGrid(st.month);
      const tab = focusDay();
      const cells = weeks.map((week) => week.map((c) => ({ ...c, ...info(c.date), overdue: Boolean((st.tasks.get(c.date) || {}).overdue) })));
      const sig = JSON.stringify([st.month, st.today, st.selected, cells.map((w) => w.map((c) => [c.note, c.open]))]);
      // Só redesenha se o que está à vista mudou; o dia que recebe o Tab acerta-se sempre
      if (sig === st.sig) { for (const b of body.querySelectorAll('button[data-date]')) b.tabIndex = b.dataset.date === tab ? 0 : -1; return; }
      st.sig = sig;
      const had = inGrid();
      root.dataset.month = st.month;
      label.textContent = monthLabel(st.month);
      body.replaceChildren(...cells.map((week) => el('tr', {}, week.map((c) => el('td', { role: 'gridcell', 'aria-selected': c.date === st.selected ? 'true' : null },
        el('button', {
          type: 'button',
          class: 'cal-day' + (c.outside ? ' outside' : '') + (c.date === st.today ? ' today' : '') + (c.date === st.selected ? ' selected' : ''),
          'data-date': c.date,
          'data-note': c.note ? '' : null,
          'data-tasks': c.open ? (c.overdue ? 'overdue' : 'open') : null,
          'aria-current': c.date === st.today ? 'date' : null,
          'aria-label': ariaText(c.date, c),
          tabindex: c.date === tab ? '0' : '-1'
        }, el('span', { class: 'cal-num', text: String(c.day) }),
        el('span', { class: 'cal-marks' },
          c.note ? el('i', { class: 'cal-mark note' }) : null,
          c.open ? el('i', { class: 'cal-mark ' + (c.overdue ? 'overdue' : 'tasks') }) : null)))))));
      if (had) dayBtn(tab)?.focus({ preventScroll: true });
      showTip(st.tip);
    }

    // Em baixo: a legenda ou, com o rato, o foco ou um toque longo num dia, o que esse dia tem
    function showTip(date) {
      st.tip = date && dayBtn(date) ? date : null;
      tip.textContent = st.tip ? tipText(st.tip, info(st.tip)) : '';
      tip.hidden = !st.tip;
      legend.hidden = Boolean(st.tip);
    }
    const restTip = () => showTip(st.pinned || (inGrid() ? document.activeElement.dataset.date : null));

    function go(month, { focus = false } = {}) {
      st.month = month;
      render();
      if (focus) dayBtn(focusDay())?.focus({ preventScroll: true });
    }

    body.addEventListener('keydown', (e) => {
      const b = e.target.closest('button[data-date]');
      if (!b || e.altKey || e.ctrlKey || e.metaKey) return;
      const to = moveDay(b.dataset.date, e.key);
      if (!to) return;
      e.preventDefault();
      e.stopPropagation();
      st.focus = to;
      // Um dia de outro mês (mesmo que esteja à vista, a cinzento) leva o calendário para esse mês
      go(monthOf(to), { focus: true });
    });
    body.addEventListener('focusin', (e) => {
      const b = e.target.closest('button[data-date]');
      if (!b) return;
      st.focus = b.dataset.date;
      for (const x of body.querySelectorAll('button[tabindex="0"]')) if (x !== b) x.tabIndex = -1;
      b.tabIndex = 0;
      showTip(b.dataset.date);
    });
    body.addEventListener('focusout', () => setTimeout(restTip, 0));

    // Rato: passar por cima de um dia mostra o que ele tem
    body.addEventListener('pointerover', (e) => {
      const b = e.target.closest('button[data-date]');
      if (b && e.pointerType === 'mouse') showTip(b.dataset.date);
    });
    body.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') restTip(); });

    // Toque longo: mostra o que o dia tem e não o abre (o clique que vem a seguir não conta)
    let press = null; // { timer, x, y }
    let held = false;
    let pinTimer = null;
    const endPress = () => { if (press) { clearTimeout(press.timer); press = null; } };
    body.addEventListener('pointerdown', (e) => {
      const b = e.target.closest('button[data-date]');
      held = false;
      endPress();
      if (!b || e.pointerType === 'mouse') return;
      const date = b.dataset.date;
      press = { x: e.clientX, y: e.clientY, timer: setTimeout(() => {
        press = null;
        held = true;
        st.pinned = date;
        showTip(date);
        clearTimeout(pinTimer);
        pinTimer = setTimeout(() => { st.pinned = null; restTip(); }, TIP_TIME);
      }, LONG_PRESS) };
    });
    body.addEventListener('pointermove', (e) => { if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) endPress(); });
    body.addEventListener('pointerup', endPress);
    body.addEventListener('pointercancel', endPress);
    // O menu de contexto que o toque longo abre no telemóvel tapava o que se quer ver
    body.addEventListener('contextmenu', (e) => { if (held || press) e.preventDefault(); });
    body.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-date]');
      if (!b) return;
      if (held) { held = false; e.preventDefault(); return; }
      st.focus = b.dataset.date;
      host.open(b.dataset.date);
    });

    return {
      el: root,
      // Os dados mudaram (ou a nota aberta): só redesenha se o que está à vista mudar
      update({ today, notes, tasks, selected = null }) {
        const day = selected !== st.selected;
        st.today = today;
        st.notes = notes || new Map();
        st.tasks = taskDays(tasks, today);
        st.selected = selected;
        // Abrir a nota de outro dia leva o calendário para o mês dela; sem isso, fica no mês onde se estava
        if (day && selected) { st.month = monthOf(selected); st.focus = selected; }
        if (!st.month) st.month = monthOf(today);
        render();
      },
      // Mostra o mês de um dia e deixa o foco pronto nele
      show(date) { st.focus = date; go(monthOf(date)); },
      focus() { dayBtn(focusDay())?.focus({ preventScroll: true }); }
    };
  }
  create.seq = 0;

  return {
    columns, monthOf, addMonths, daysInMonth, weekday, dayIn, monthGrid, monthLabel, moveDay,
    dayOfNote, dailyNotes, taskDays, describe, tipText, ariaText, create
  };
});
