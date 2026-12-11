/* Markton: Markdown -> HTML seguro (KaTeX, Mermaid, realce, [[ligações]]). Partilhado pela app e pela página pública. */
(() => {
  'use strict';

  // Os textos vêm de public/i18n (markdown.*), na língua da app
  const I18N = window.MarktonI18n;
  const { t } = I18N;
  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Botão de copiar do código escrito com três ou mais crases (blocos ``` e ```assim``` no meio do texto), aqui, no
  // texto formatado (js/livepreview.js) e na página pública. Copia o texto tal como está, sem as crases nem a língua.
  // O navigator.clipboard só existe num contexto seguro (HTTPS ou localhost): por http simples copia-se por uma
  // textarea escondida e document.execCommand('copy'); se nem isso der, seleciona-se o código para o Ctrl+C.
  const COPY_ICON = '<svg class="code-copy-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">' +
    '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
    '<path d="M3.5 10.5h-.5A1.5 1.5 0 0 1 1.5 9V3A1.5 1.5 0 0 1 3 1.5h6A1.5 1.5 0 0 1 10.5 3v.5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
  // O HTML do botão; inline: só o ícone, para caber numa linha de texto
  const copyButtonHtml = (inline) => `<button type="button" class="code-copy${inline ? ' code-copy-inline' : ''}" aria-label="${escapeHtml(t('codigoCopiar.rotulo'))}">` +
    COPY_ICON + (inline ? '' : `<span class="code-copy-text">${escapeHtml(t('comum.copiar'))}</span>`) + '</button>';
  function copyButton(inline) {
    const tpl = document.createElement('template');
    tpl.innerHTML = copyButtonHtml(inline);
    return tpl.content.firstChild;
  }
  // O texto de um bloco: o markdown-it deixa sempre a mudança de linha do fim, que não se copia (colado num
  // terminal, já corria o último comando)
  const blockText = (s) => String(s).replace(/\r?\n$/, '');
  // O código ao lado do botão (no .code-block, ou o <code> logo antes, no código no meio do texto)
  function codeOfButton(btn) {
    if (btn.tagName === 'CODE') return btn; // código com uma crase: copia-se clicando nele
    const block = btn.closest('.code-block');
    if (block) return block.querySelector('pre code');
    const prev = btn.previousElementSibling;
    return prev && prev.tagName === 'CODE' ? prev : null;
  }
  async function writeClipboard(text) {
    if (navigator.clipboard && window.isSecureContext !== false) {
      try { await navigator.clipboard.writeText(text); return true; } catch { /* tenta a textarea */ }
    }
    const active = document.activeElement;
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', ''); // num telemóvel não abre o teclado
    ta.setAttribute('aria-hidden', 'true');
    ta.tabIndex = -1;
    ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;pointer-events:none';
    document.body.append(ta);
    let ok = false;
    try {
      ta.focus({ preventScroll: true });
      ta.select();
      ta.setSelectionRange(0, text.length);
      ok = document.execCommand('copy');
    } catch { ok = false; }
    ta.remove();
    if (active && active !== document.body && active.isConnected && active.focus) active.focus({ preventScroll: true });
    return ok;
  }
  // Uma só região aria-live para os leitores de ecrã (os botões mudam de texto, mas o aria-label não)
  let liveRegion = null;
  function announce(msg) {
    if (!liveRegion || !liveRegion.isConnected) {
      liveRegion = document.createElement('div');
      liveRegion.className = 'sr-only code-copy-status';
      liveRegion.setAttribute('role', 'status');
      liveRegion.setAttribute('aria-live', 'polite');
      document.body.append(liveRegion);
    }
    liveRegion.textContent = '';
    setTimeout(() => { liveRegion.textContent = msg; }, 30);
  }
  function selectContents(node) {
    const sel = window.getSelection();
    const r = document.createRange();
    r.selectNodeContents(node);
    sel.removeAllRanges();
    sel.addRange(r);
  }
  const copyKey = () => (/Mac|iPhone|iPad/.test(navigator.platform || '') ? '\u2318C' : 'Ctrl+C');
  // Copia e mostra o resultado no botão. opts.text: o que copiar (por omissão, o código ao lado do botão);
  // opts.select(): o que fazer se não der para copiar (por omissão, selecionar o código)
  async function copyCode(btn, opts = {}) {
    const code = codeOfButton(btn);
    const text = opts.text !== undefined ? opts.text : (code ? (code.closest('pre') ? blockText(code.textContent) : code.textContent) : '');
    const ok = await writeClipboard(text);
    if (!ok) {
      if (opts.select) opts.select(); else if (code) selectContents(code);
    }
    const label = btn.querySelector('.code-copy-text');
    const msg = ok ? t('comum.copiado') : t('codigoCopiar.prima', { tecla: copyKey() });
    // sem texto no botão (o pequeno, e o código com uma crase), a mensagem aparece num balão (CSS, data-msg)
    if (label) label.textContent = msg; else btn.dataset.msg = msg;
    btn.classList.toggle('copied', ok);
    btn.classList.toggle('copy-failed', !ok);
    announce(ok ? t('codigoCopiar.copiado') : t('codigoCopiar.selecionado', { tecla: copyKey() }));
    clearTimeout(btn._copyTimer);
    btn._copyTimer = setTimeout(() => {
      if (label) label.textContent = t('comum.copiar');
      delete btn.dataset.msg;
      btn.classList.remove('copied', 'copy-failed');
    }, ok ? 1600 : 4000);
    return ok;
  }
  // Os botões de copiar e o código com uma crase (que se copia com um clique) numa página desenhada: a
  // pré-visualização (o modo Ler) e a página pública. Um clique que deixa texto selecionado (arrastar, duplo ou
  // triplo clique) não copia: o primeiro clique espera um pouco para ver se vem outro.
  const CLICK_WAIT = 400;
  function bindCodeCopy(root) {
    let pending = null;
    const cancel = () => { clearTimeout(pending); pending = null; };
    const selected = () => { const sel = window.getSelection(); return Boolean(sel && !sel.isCollapsed && sel.toString()); };
    root.addEventListener('click', (e) => {
      const btn = e.target.closest('.code-copy');
      if (btn && root.contains(btn)) { e.preventDefault(); copyCode(btn); return; }
      const code = e.target.closest('code.code-click');
      if (!code || !root.contains(code) || code.closest('a')) return; // numa ligação, o clique segue a ligação
      cancel();
      if (e.detail > 1 || selected()) return;
      pending = setTimeout(() => { pending = null; if (!selected()) copyCode(code); }, CLICK_WAIT);
    });
    root.addEventListener('keydown', (e) => {
      const code = e.target.closest && e.target.closest('code.code-click');
      if (!code || code.closest('a') || (e.key !== 'Enter' && e.key !== ' ') || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      copyCode(code);
    });
    // um duplo clique (ou toque) no código seleciona-o e fica no modo em que está
    const own = (e) => e.target instanceof Element && e.target.closest('code.code-click, .code-copy');
    for (const type of ['dblclick', 'pointerup']) root.addEventListener(type, (e) => { if (own(e)) e.stopPropagation(); });
  }

  // Imagens de outros sites. Quem abre uma nota com uma destas imagens faz um pedido a esse site, que fica a
  // saber o endereço IP e a hora. Modos: 'sempre' carrega, 'pedir' põe um botão no lugar de cada imagem,
  // 'nunca' não carrega. O que já se pediu para mostrar fica à vista até recarregar a página.
  const shownExternal = new Set();
  let externalGen = 0; // muda quando se mostra alguma imagem (quem guarda blocos já desenhados volta a desenhá-los)
  const isExternal = (u) => /^(?:https?:)?\/\//i.test(String(u || '').trim());
  const hostOf = (u) => { try { return new URL(u, location.href).hostname; } catch { return t('markdown.outroSite'); } };
  // O que fica no lugar da imagem, ou null se pode ser carregada
  function externalImage(src, alt, mode) {
    if ((mode !== 'pedir' && mode !== 'nunca') || !isExternal(src)) return null;
    if (mode === 'pedir' && shownExternal.has(src)) return null;
    const ph = document.createElement(mode === 'pedir' ? 'button' : 'span');
    ph.className = 'img-ext';
    if (mode === 'pedir') {
      ph.type = 'button';
      ph.dataset.src = src;
      ph.dataset.alt = alt || '';
      ph.title = src;
      ph.textContent = t('markdown.mostrarImagem', { site: hostOf(src) });
    } else ph.textContent = t('markdown.imagemNaoCarregada', { site: hostOf(src) });
    return ph;
  }
  function blockExternal(root, mode) {
    if (mode !== 'pedir' && mode !== 'nunca') return;
    // as outras formas de pedir uma imagem a outro site: fundos em style, srcset, <picture>, capas de vídeo, imagens dentro de SVG
    root.querySelectorAll('[style]').forEach((n) => { if (/url\s*\(\s*['"]?(?!#)/i.test(n.getAttribute('style'))) n.removeAttribute('style'); });
    root.querySelectorAll('[srcset]').forEach((n) => n.removeAttribute('srcset'));
    root.querySelectorAll('picture > source').forEach((n) => n.remove());
    root.querySelectorAll('[poster]').forEach((n) => n.removeAttribute('poster'));
    root.querySelectorAll('svg image, svg feImage, svg use').forEach((n) => { if (isExternal(n.getAttribute('href') || n.getAttribute('xlink:href'))) n.remove(); });
    root.querySelectorAll('img').forEach((img) => {
      const ph = externalImage(img.getAttribute('src'), img.getAttribute('alt'), mode);
      if (ph) img.replaceWith(ph);
    });
  }
  // Clicar num dos botões mostra todas as imagens dessa nota de uma vez
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('button.img-ext');
    if (!b) return;
    e.preventDefault();
    const scope = b.closest('.sheet, .cm-content') || document;
    scope.querySelectorAll('button.img-ext').forEach((x) => {
      shownExternal.add(x.dataset.src);
      const img = document.createElement('img');
      img.alt = x.dataset.alt || '';
      img.loading = 'lazy';
      img.decoding = 'async';
      if (x.closest('.cm-content')) {
        img.className = 'cm-lp-img';
        img.addEventListener('load', () => window.dispatchEvent(new Event('resize'))); // o editor volta a medir as linhas
      }
      img.src = x.dataset.src;
      x.replaceWith(img);
    });
    externalGen++;
  });

  // PDF anexado: ![nome](/media/….pdf) mostra o PDF na nota
  const PDF_SRC = /^\/media\/[a-f0-9]{32}\.pdf$/;
  function pdfBox(src, name) {
    const box = document.createElement('span');
    box.className = 'pdf-embed';
    const head = document.createElement('span');
    head.className = 'pdf-head';
    const label = document.createElement('span');
    label.className = 'pdf-name';
    label.textContent = name || 'PDF';
    const open = document.createElement('a');
    open.className = 'pdf-open';
    open.href = src;
    open.target = '_blank';
    open.rel = 'noopener';
    open.textContent = t('markdown.abrir');
    head.append(label, open);
    const frame = document.createElement('iframe');
    frame.src = src + '#view=FitH'; // ajustado à largura
    frame.title = name || 'PDF';
    frame.loading = 'lazy';
    box.append(head, frame);
    return box;
  }

  function mathPlugin(md) {
    md.inline.ruler.after('escape', 'math_inline', (st, silent) => {
      const src = st.src;
      const start = st.pos;
      if (src[start] !== '$' || src[start + 1] === '$') return false;
      const first = src[start + 1];
      if (!first || /\s/.test(first)) return false;
      let end = start + 1;
      while ((end = src.indexOf('$', end)) !== -1) {
        if (src[end - 1] !== '\\') break;
        end += 1;
      }
      if (end === -1) return false;
      if (/\s/.test(src[end - 1]) || /\d/.test(src[end + 1] || '')) return false;
      if (end === start + 1) return false;
      if (!silent) {
        const t = st.push('math_inline', 'math', 0);
        t.content = src.slice(start + 1, end);
      }
      st.pos = end + 1;
      return true;
    });

    md.block.ruler.before('fence', 'math_block', (st, startLine, endLine, silent) => {
      let pos = st.bMarks[startLine] + st.tShift[startLine];
      let max = st.eMarks[startLine];
      if (st.sCount[startLine] - st.blkIndent >= 4) return false;
      if (st.src.slice(pos, pos + 2) !== '$$') return false;
      if (silent) return true;
      const first = st.src.slice(pos + 2, max);
      let content = '';
      let line = startLine;
      const oneLine = first.trim().endsWith('$$') && first.trim().length > 2;
      if (oneLine) {
        content = first.trim().slice(0, -2);
      } else {
        const parts = first.trim() ? [first] : [];
        let found = false;
        while (++line < endLine) {
          pos = st.bMarks[line] + st.tShift[line];
          max = st.eMarks[line];
          const text = st.src.slice(pos, max);
          if (text.trim().endsWith('$$')) {
            parts.push(text.trim().slice(0, -2));
            found = true;
            break;
          }
          parts.push(st.src.slice(st.bMarks[line], max));
        }
        if (!found) return false;
        content = parts.join('\n');
      }
      st.line = line + 1;
      const t = st.push('math_block', 'math', 0);
      t.block = true;
      t.content = content;
      t.map = [startLine, st.line];
      return true;
    }, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });

    const tex = (src, displayMode) => {
      try {
        return katex.renderToString(src, { displayMode, throwOnError: false, output: 'htmlAndMathml', trust: false });
      } catch (e) {
        return `<span class="render-error">${escapeHtml(String(e.message || e))}</span>`;
      }
    };
    md.renderer.rules.math_inline = (tokens, i) => tex(tokens[i].content, false);
    md.renderer.rules.math_block = (tokens, i) => {
      const t = tokens[i];
      return `<div class="math-block"${t.map && t.level === 0 ? ` data-line="${t.map[0]}"` : ''}>${tex(t.content, true)}</div>\n`;
    };
  }

  // As propriedades do topo da nota (frontmatter; as regras estão em js/propriedades.js) não são texto da nota:
  // não contam para títulos nem para as etiquetas do texto. Aqui ficam trocadas por espaços (as linhas mantêm-se).
  const maskProps = (text) => (window.MarktonPropriedades ? window.MarktonPropriedades.mask(text) : String(text));

  /* ---------- Títulos e secções (para [[Nota#Título]] e ![[Nota#Título]]) ---------- */

  const foldTitle = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[*_`~[\]]/g, '').replace(/\s+/g, ' ').trim();

  // [{ line (0-based), level, text }] dos títulos "# …" (fora de blocos de código)
  function headingsOf(text) {
    const out = [];
    let fence = null;
    maskProps(text).split('\n').forEach((line, i) => {
      const t = line.trim();
      const f = /^(`{3,}|~{3,})/.exec(t);
      if (fence) { if (f && t.startsWith(fence)) fence = null; return; }
      if (f) { fence = f[1]; return; }
      const m = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line);
      if (m && m[2]) out.push({ line: i, level: m[1].length, text: m[2].replace(/\[\[([^[\]|]*\|)?([^[\]]*)\]\]/g, '$2').replace(/[*_`~]/g, '').trim() });
    });
    return out;
  }
  const findHeading = (text, anchor) => {
    const want = foldTitle(anchor);
    const h = headingsOf(text).find((x) => foldTitle(x.text) === want);
    return h ? h.line : -1;
  };
  // A secção de um título: do título até ao próximo do mesmo nível ou acima. null se não existir
  function sectionOf(text, anchor) {
    const hs = headingsOf(text);
    const want = foldTitle(anchor);
    const i = hs.findIndex((x) => foldTitle(x.text) === want);
    if (i < 0) return null;
    const next = hs.slice(i + 1).find((x) => x.level <= hs[i].level);
    const lines = String(text).split('\n');
    return lines.slice(hs[i].line, next ? next.line : lines.length).join('\n').replace(/\s+$/, '') + '\n';
  }
  // "Nota#Título" -> ["Nota", "Título"]
  const splitAnchor = (t) => { const i = t.indexOf('#'); return i < 0 ? [t.trim(), ''] : [t.slice(0, i).trim(), t.slice(i + 1).trim()]; };

  /* ---------- Índice de uma nota já desenhada (o painel «Sobre esta nota» da app e a página pública) ---------- */

  // Os títulos da nota (fora das notas embutidas), cada um com o seu id (titulo-1, titulo-2…)
  function outlineHeadings(root) {
    const hs = [...root.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter((h) => !h.closest('.embed'));
    hs.forEach((h, i) => { h.id = 'titulo-' + (i + 1); });
    return hs;
  }
  // A lista do índice (ul.outline): um item por título, com o nível na classe (l1…l6). pick(i) ao escolher um;
  // link: ligações para #titulo-N (página pública) em vez de botões (app); untitled: o texto de um título vazio
  function fillOutline(list, headings, { pick, link = false, untitled = '' }) {
    list.replaceChildren(...headings.map((h, i) => {
      const label = h.textContent.trim() || untitled;
      const li = document.createElement('li');
      li.className = 'l' + h.tagName[1];
      const b = document.createElement(link ? 'a' : 'button');
      if (link) b.href = '#' + h.id;
      else b.type = 'button';
      b.title = label;
      b.textContent = label;
      b.addEventListener('click', (e) => { e.preventDefault(); pick(i); });
      li.append(b);
      return li;
    }));
  }
  // O título da secção à vista: o último cujo topo já passou `top` (pos(h): a posição do título, na mesma medida)
  function activeHeading(headings, pos, top) {
    let active = 0;
    for (let i = 0; i < headings.length; i++) { if (pos(headings[i]) <= top) active = i; else break; }
    return active;
  }
  // Marca no índice o título i (e só esse); os leitores de ecrã ouvem-no como a posição atual
  function markOutline(list, i) {
    list.querySelectorAll('a, button').forEach((b, j) => {
      b.classList.toggle('active', j === i);
      if (j === i) b.setAttribute('aria-current', 'location');
      else b.removeAttribute('aria-current');
    });
  }

  // As palavras de um texto (a barra de estado e o «Sobre esta nota» da app, a página pública)
  const countWords = (text) => (String(text).match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;

  // O "]]" que fecha uma ligação aberta em `from`, só nos 300 caracteres seguintes (o máximo de uma ligação), ou -1.
  // Procurar no resto do texto fazia cada "[[" sem fecho percorrê-lo todo (tempo quadrático numa linha com muitos).
  const closeWiki = (src, from) => { const i = src.slice(from, from + 302).indexOf(']]'); return i < 0 ? -1 : from + i; };

  // [[Nome]], [[Pasta/Nome]], [[Nome|texto]], [[Nome#Título]], [[#Título]] e ![[Nome]] (nota embutida)
  function wikiPlugin(md, getResolver) {
    md.inline.ruler.before('link', 'wikiembed', (st, silent) => {
      const src = st.src;
      const start = st.pos;
      if (src.charCodeAt(start) !== 0x21 || src.charCodeAt(start + 1) !== 0x5B || src.charCodeAt(start + 2) !== 0x5B) return false;
      const end = closeWiki(src, start + 3);
      if (end < 0) return false;
      const inner = src.slice(start + 3, end);
      if (!inner.trim() || inner.includes('\n') || inner.includes('[') || inner.length > 300) return false;
      if (!silent) {
        const bar = inner.indexOf('|');
        const t = st.push('wikiembed', 'div', 0);
        t.meta = { target: (bar >= 0 ? inner.slice(0, bar) : inner).trim() };
      }
      st.pos = end + 2;
      return true;
    });
    md.renderer.rules.wikiembed = (tokens, i) => `<span class="embed-ph" data-target="${escapeHtml(tokens[i].meta.target)}"></span>`;

    md.inline.ruler.before('link', 'wikilink', (st, silent) => {
      const src = st.src;
      const start = st.pos;
      if (src.charCodeAt(start) !== 0x5B || src.charCodeAt(start + 1) !== 0x5B) return false;
      const end = closeWiki(src, start + 2);
      if (end < 0) return false;
      const inner = src.slice(start + 2, end);
      if (!inner.trim() || inner.includes('\n') || inner.includes('[') || inner.length > 300) return false;
      if (!silent) {
        const bar = inner.indexOf('|');
        const target = (bar >= 0 ? inner.slice(0, bar) : inner).trim();
        const label = bar >= 0 ? inner.slice(bar + 1).trim() : '';
        const t = st.push('wikilink', 'a', 0);
        t.meta = { target, label };
      }
      st.pos = end + 2;
      return true;
    });
    md.renderer.rules.wikilink = (tokens, i) => {
      const { target } = tokens[i].meta;
      const r = getResolver()(target);
      let label = tokens[i].meta.label;
      if (!label) {
        // [[Nota#Título]] mostra "Nota › Título"; [[#Título]] só "Título"
        const [base, anchor] = splitAnchor(target);
        label = r && r.anchor ? (base ? `${base} › ${anchor}` : anchor) : target;
      }
      if (!r || !r.href) return `<span class="wikilink missing" title="${escapeHtml(t('markdown.inexistente'))}">${escapeHtml(label)}</span>`;
      return `<a class="wikilink${r.missing ? ' missing' : ''}" href="${escapeHtml(r.href)}" data-wiki="${escapeHtml(r.path || target)}"${r.title ? ` title="${escapeHtml(r.title)}"` : r.missing ? ` title="${escapeHtml(t('markdown.criar'))}"` : ''}>${escapeHtml(label)}</a>`;
    };
  }

  // #etiquetas (as regras estão em js/etiquetas.js): aqui só o desenho, a partir de uma posição do texto
  const TAG_AT = /#([\p{L}\p{N}_-]+(?:\/[\p{L}\p{N}_-]+)*)/uy;
  const { cleanTag } = window.MarktonEtiquetas;

  // Datas das tarefas ("📅 AAAA-MM-DD" ou "@AAAA-MM-DD" na linha da tarefa; as regras estão em js/tarefas.js):
  // em vez do texto fica uma pequena etiqueta ("hoje", "7 dez"), a vermelho se a tarefa estiver por fazer e a
  // data já tiver passado. `data-due` guarda a data tal como está escrita (para exportar e imprimir).
  function dueChip(date, done, today = window.MarktonTarefas.isoDate(new Date())) {
    const T = window.MarktonTarefas;
    const bucket = T.bucketOf({ due: date, done }, today);
    const chip = document.createElement('span');
    chip.className = 'due' + (bucket === 'overdue' ? ' overdue' : bucket === 'today' ? ' today' : '');
    chip.textContent = T.dueLabel(date, today);
    chip.title = t(bucket === 'overdue' ? 'markdown.atrasada' : 'markdown.data', { data: T.dueLong(date) });
    chip.dataset.due = date;
    return chip;
  }
  function markDueDates(root) {
    const T = window.MarktonTarefas;
    if (!T) return;
    const today = T.isoDate(new Date());
    root.querySelectorAll('li.task-list-item').forEach((li) => {
      const box = li.querySelector('input[type="checkbox"]');
      const walker = root.ownerDocument.createTreeWalker(li, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const p = n.parentElement;
        // só o texto desta tarefa (não o das sub-listas), fora de código, ligações e fórmulas
        if (!p || p.closest('li') !== li || p.closest('code, pre, a, .katex, .math-block')) continue;
        const token = T.dueTokens(n.nodeValue)[0];
        if (!token) continue;
        const rest = n.splitText(token.from);
        rest.nodeValue = rest.nodeValue.slice(token.to - token.from);
        rest.before(dueChip(token.date, Boolean(box && box.checked), today));
        return; // a data da tarefa é a primeira da linha
      }
    });
  }

  // `links`: na app, as etiquetas são ligações (filtram a lista); na página pública, só texto
  function tagPlugin(md, links) {
    md.inline.ruler.push('tag', (st, silent) => {
      const src = st.src;
      const pos = st.pos;
      if (src.charCodeAt(pos) !== 0x23 || (pos > 0 && !/\s/.test(src[pos - 1]))) return false;
      TAG_AT.lastIndex = pos;
      const m = TAG_AT.exec(src);
      if (!m) return false;
      const tag = cleanTag(m[1]);
      if (!tag) return false;
      if (!silent) {
        const t = st.push('tag', 'a', 0);
        t.meta = { tag };
      }
      st.pos = pos + 1 + tag.length;
      return true;
    });
    md.renderer.rules.tag = (tokens, i) => {
      const tag = escapeHtml(tokens[i].meta.tag);
      return links ? `<a class="tag" href="#" data-tag="${tag}">#${tag}</a>` : `<span class="tag">#${tag}</span>`;
    };
  }

  // Callouts do Obsidian (> [!tipo] Título): a citação passa a <div class="callout callout-<tipo>">, com o título (e o
  // ícone) por cima do resto. As regras estão em js/callouts.js; o texto da nota não muda.
  function calloutPlugin(md) {
    const C = window.MarktonCallouts;
    if (!C) return;
    // Depois de ler os blocos e antes de ler o texto de cada um: o título ainda leva a formatação (negrito, ligações…)
    md.core.ruler.after('block', 'callout', (st) => {
      const toks = st.tokens;
      for (let i = 0; i < toks.length; i++) {
        const open = toks[i];
        if (open.type !== 'blockquote_open' || !toks[i + 2] || toks[i + 1].type !== 'paragraph_open' || toks[i + 2].type !== 'inline') continue;
        const inline = toks[i + 2];
        const nl = inline.content.indexOf('\n');
        const c = C.parse(nl < 0 ? inline.content : inline.content.slice(0, nl));
        if (!c) continue;
        // o fecho desta citação (pode haver outras lá dentro)
        let close = i;
        for (let depth = 0; close < toks.length; close++) {
          if (toks[close].type === 'blockquote_open') depth++;
          else if (toks[close].type === 'blockquote_close' && --depth === 0) break;
        }
        if (close >= toks.length) continue;
        open.tag = 'div';
        open.attrJoin('class', `callout callout-${c.kind}`);
        open.attrSet('data-callout', c.type);
        toks[close].tag = 'div';
        const lvl = open.level + 1;
        const tok = (type, nesting, extra = {}) => Object.assign(new st.Token(type, '', nesting), { block: true, level: lvl }, extra);
        const title = Object.assign(new st.Token('inline', '', 0), { content: c.title || C.defaultTitle(c.type), children: [], level: lvl + 1, map: open.map });
        const head = [tok('callout_title_open', 1, { meta: c }), title, tok('callout_title_close', -1)];
        // o resto do primeiro parágrafo (sem a linha do título) fica no corpo; se não houver, o parágrafo sai
        const rest = nl < 0 ? '' : inline.content.slice(nl + 1);
        const firstPara = rest.trim() ? 0 : 3;
        if (rest.trim()) inline.content = rest;
        toks.splice(close, 0, tok('callout_body_close', -1));
        toks.splice(i + 1, firstPara, ...head, tok('callout_body_open', 1));
      }
    });
    md.renderer.rules.callout_title_open = (tokens, i) => `<div class="callout-title">${C.icon(tokens[i].meta.kind)}<span class="callout-title-text">`;
    md.renderer.rules.callout_title_close = () => '</span></div>\n';
    md.renderer.rules.callout_body_open = () => '<div class="callout-body">\n';
    md.renderer.rules.callout_body_close = () => '</div>\n';
  }

  /**
   * opts.isDark(): tema atual (para o Mermaid)
   * opts.resolveWiki(target): { href, path, missing, title } ou null (title: o texto ao passar por cima)
   * opts.mediaUrl(src): reescreve URLs /media/... (página pública)
   * opts.tagLinks: as #etiquetas são ligações (na app)
   * opts.loadEmbed(path): Promise<{ content }> para as notas embutidas ![[Nota]] (sem isto, ficam como ligações)
   * opts.properties: false esconde a tabela de propriedades (página pública)
   * opts.renderView(consulta, ctx): Promise<elemento> com o resultado de um bloco ```vista (sem isto, o bloco
   *   fica como código: a página pública não consulta outras notas)
   */
  function create(opts = {}) {
    let resolver = opts.resolveWiki || ((t) => ({ href: '#' + encodeURIComponent(t), path: t }));
    const md = window.markdownit({ html: true, linkify: true, typographer: false })
      .use(window.markdownitTaskLists, { enabled: false, label: true })
      .use(mathPlugin)
      .use(wikiPlugin, () => resolver)
      .use(tagPlugin, Boolean(opts.tagLinks))
      .use(calloutPlugin);

    // Linha de origem de cada bloco, para sincronizar o scroll e o índice
    md.core.ruler.push('line_attrs', (st) => {
      for (const t of st.tokens) if (t.map && t.nesting === 1 && t.level === 0) t.attrSet('data-line', String(t.map[0]));
    });
    const lineAttr = (t) => (t.map && t.level === 0 ? ` data-line="${t.map[0]}"` : '');

    md.renderer.rules.fence = (tokens, idx) => {
      const t = tokens[idx];
      const info = (t.info || '').trim().split(/\s+/)[0];
      if (info === 'mermaid') return `<pre class="mermaid-src"${lineAttr(t)}>${escapeHtml(t.content)}</pre>\n`;
      if (info === 'vista' && opts.renderView) return `<pre class="vista-src"${lineAttr(t)}>${escapeHtml(t.content)}</pre>\n`;
      let body = escapeHtml(t.content);
      let cls = '';
      if (info && window.hljs && hljs.getLanguage(info)) {
        try { body = hljs.highlight(t.content, { language: info, ignoreIllegals: true }).value; cls = ` class="hljs language-${escapeHtml(info)}"`; } catch { /* sem realce */ }
      }
      return `<div class="code-block"${lineAttr(t)}><div class="code-head"><span class="dots"><i></i><i></i><i></i></span>` +
        `<span class="lang">${escapeHtml(info || I18N.t('markdown.texto'))}</span>${copyButtonHtml(false)}</div>` +
        `<pre><code${cls}>${body}</code></pre></div>\n`;
    };
    // Código no meio do texto: com três ou mais crases (```assim```) leva um botão de copiar pequeno; com uma ou
    // duas não (não estraga a seleção do texto)
    md.renderer.rules.code_inline = (tokens, idx) => {
      const t = tokens[idx];
      const code = `<code>${escapeHtml(t.content)}</code>`;
      // com uma ou duas, copia-se com um clique no próprio código (no Ler; no Formatado o clique põe lá o cursor)
      if ((t.markup || '').length >= 3) return `<span class="code-inline-copy">${code}${copyButtonHtml(true)}</span>`;
      return `<code class="code-click" tabindex="0" role="button" title="${escapeHtml(I18N.t('codigoCopiar.clicar'))}" ` +
        `aria-label="${escapeHtml(I18N.t('codigoCopiar.rotuloTexto', { codigo: t.content }))}">${escapeHtml(t.content)}</code>`;
    };
    md.renderer.rules.table_open = (tokens, idx) => `<div class="table-wrap"${lineAttr(tokens[idx])}><table>\n`;
    md.renderer.rules.table_close = () => '</table></div>\n';
    const imageRule = md.renderer.rules.image;
    md.renderer.rules.image = (tokens, idx, o, env, self) => {
      const t = tokens[idx];
      const src = t.attrGet('src') || '';
      if (!PDF_SRC.test(src)) return imageRule(tokens, idx, o, env, self);
      const name = self.renderInlineAsText(t.children || [], o, env);
      return `<span class="pdf-ph" data-src="${escapeHtml(src)}" data-name="${escapeHtml(name)}"></span>`;
    };

    const purify = window.DOMPurify(window);
    purify.addHook('afterSanitizeAttributes', (node) => {
      if (node.tagName === 'A' && node.getAttribute('href')) {
        const href = node.getAttribute('href');
        if (/^https?:\/\//i.test(href)) {
          node.setAttribute('target', '_blank');
          node.setAttribute('rel', 'noopener noreferrer');
        }
      }
    });

    const mermaidCache = new Map();
    let mermaidSeq = 0;
    function initMermaid() {
      if (!window.mermaid) return;
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: opts.isDark && opts.isDark() ? 'dark' : 'neutral',
        fontFamily: 'system-ui, sans-serif',
        flowchart: { htmlLabels: false }
      });
      mermaidCache.clear();
    }
    initMermaid();

    // O Mermaid não aguenta renderizações em paralelo: ficam em fila, e cada uma limpa só os seus elementos temporários
    let queue = Promise.resolve();
    function enqueue(fn) {
      const run = queue.then(fn, fn);
      queue = run.catch(() => {});
      return run;
    }
    async function drawOne(src) {
      const id = 'mmd-' + (++mermaidSeq);
      try {
        const out = await mermaid.render(id, src);
        return out.svg;
      } finally {
        document.getElementById(id)?.remove();
        document.getElementById('d' + id)?.remove();
      }
    }

    async function renderMermaid(root) {
      const nodes = [...root.querySelectorAll('pre.mermaid-src')];
      if (!nodes.length || !window.mermaid) return;
      for (const node of nodes) {
        const src = node.textContent;
        const box = document.createElement('div');
        box.className = 'mermaid';
        if (node.dataset.line) box.dataset.line = node.dataset.line;
        let svg = mermaidCache.get(src);
        if (!svg) {
          try {
            svg = await enqueue(() => drawOne(src));
            mermaidCache.set(src, svg);
          } catch (e) {
            svg = `<div class="render-error">${escapeHtml(t('markdown.erroDiagrama', { erro: String((e && e.message) || e).split('\n')[0] }))}</div>`;
          }
        }
        box.innerHTML = svg;
        if (node.parentNode) node.replaceWith(box);
      }
    }

    // Um valor (de uma propriedade ou de uma coluna de uma vista) em nós do DOM, sem HTML vindo da nota:
    // listas item a item, datas por extenso, sim/não, [[ligações]] para outras notas e endereços http(s).
    // `tags`: os itens são etiquetas (na app, ligações que filtram a lista)
    function valueNode(value, { tags = false, doc = document } = {}) {
      const P = window.MarktonPropriedades;
      const span = (cls, text) => { const s = doc.createElement('span'); s.className = cls; if (text !== undefined) s.textContent = text; return s; };
      if (Array.isArray(value)) {
        const box = span('prop-list');
        // (as etiquetas já vêm cada uma na sua caixa: basta um espaço entre elas)
        value.filter((v) => v !== null && v !== '').forEach((v, i) => { if (i) box.append(tags ? ' ' : ', '); box.append(valueNode(v, { tags, doc })); });
        if (!box.childNodes.length) return span('prop-empty', '—');
        return box;
      }
      const type = P ? P.typeOf(value) : 'text';
      if (type === 'empty') return span('prop-empty', '—');
      if (type === 'boolean') return span('prop-bool' + (value ? ' on' : ''), t(value ? 'propriedades.sim' : 'propriedades.nao'));
      if (type === 'date') { const t = doc.createElement('time'); t.dateTime = value; t.textContent = P.fmtDate(value); return t; }
      const text = String(value);
      if (tags) {
        const tag = text.replace(/^#/, '');
        const a = doc.createElement(opts.tagLinks ? 'a' : 'span');
        a.className = 'tag';
        a.textContent = '#' + tag;
        if (opts.tagLinks) { a.setAttribute('href', '#'); a.dataset.tag = tag; }
        return a;
      }
      const wiki = /^\[\[([^[\]|\n]+)(?:\|([^[\]\n]*))?\]\]$/.exec(text);
      if (wiki) {
        const r = resolver(wiki[1].trim());
        const a = doc.createElement(r && r.href ? 'a' : 'span');
        a.className = 'wikilink' + (!r || r.missing || !r.href ? ' missing' : '');
        a.textContent = (wiki[2] || '').trim() || wiki[1].trim();
        if (r && r.href) { a.setAttribute('href', r.href); a.dataset.wiki = r.path || wiki[1].trim(); }
        if (r && r.title) a.title = r.title;
        return a;
      }
      if (/^https?:\/\/\S+$/i.test(text)) {
        const a = doc.createElement('a');
        a.setAttribute('href', text);
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = text;
        return a;
      }
      return span('prop-text', text);
    }

    // As propriedades da nota numa tabela compacta (chave e valor por linha); as linhas que não foram lidas
    // aparecem tal como estão escritas, com o motivo
    function propsTable(fm, doc = document) {
      const P = window.MarktonPropriedades;
      const box = doc.createElement('dl');
      box.className = 'props';
      box.dataset.line = '0';
      const row = (cls, key, ...value) => {
        const r = doc.createElement('div');
        r.className = cls;
        const dt = doc.createElement('dt');
        dt.textContent = key;
        const dd = doc.createElement('dd');
        dd.append(...value);
        r.append(dt, dd);
        box.append(r);
      };
      for (const e of fm.entries) {
        const tags = ['tags', 'tag', 'etiquetas', 'etiqueta'].includes(P.fold(e.key));
        // um número aparece como está escrito (12.50 não passa a 12.5)
        const node = e.type === 'number' ? Object.assign(doc.createElement('span'), { className: 'prop-text', textContent: e.raw }) : valueNode(e.value, { tags, doc });
        row('prop', e.key, node);
      }
      for (const err of fm.errors) {
        const code = doc.createElement('code');
        code.textContent = err.text.trim();
        row('prop prop-error', t('markdown.linha', { n: err.line }), code, ' ' + err.message);
      }
      return box;
    }

    const inert = document.implementation.createHTMLDocument('');
    // props: false não mostra a tabela de propriedades (notas embutidas)
    function build(text, { props = true } = {}) {
      // As propriedades do topo não passam pelo Markdown: no lugar delas ficam linhas vazias (os números de
      // linha dos blocos continuam certos) e, por cima do texto, a tabela
      const P = window.MarktonPropriedades;
      const fm = P ? P.parse(text) : null;
      if (fm && fm.has) text = '\n'.repeat(fm.lines) + String(text).slice(fm.end);
      const html = purify.sanitize(md.render(text), {
        ADD_ATTR: ['target'],
        FORBID_TAGS: ['form', 'style'],
        // id e name do HTML das notas levam um prefixo: não se confundem com os elementos da própria app
        SANITIZE_NAMED_PROPS: true,
        USE_PROFILES: { html: true, svg: true, mathMl: true }
      });
      // Num documento à parte, inerte: uma <img> criada no documento da página começa logo a ser pedida,
      // mesmo sem estar à vista. Assim só são pedidas as que ficarem na nota depois de tratadas.
      const tmp = inert.createElement('div');
      tmp.innerHTML = html;
      tmp.querySelectorAll('input:not([type="checkbox"])').forEach((n) => n.remove());
      markDueDates(tmp);
      if (opts.mediaUrl) {
        tmp.querySelectorAll('img[src^="/media/"]').forEach((img) => img.setAttribute('src', opts.mediaUrl(img.getAttribute('src'))));
      }
      blockExternal(tmp, opts.externalImages ? opts.externalImages() : 'sempre');
      tmp.querySelectorAll('img').forEach((img) => { img.loading = 'lazy'; img.decoding = 'async'; });
      tmp.querySelectorAll('span.pdf-ph').forEach((ph) => {
        const src = ph.dataset.src || '';
        if (!PDF_SRC.test(src)) { ph.remove(); return; }
        ph.replaceWith(pdfBox(opts.mediaUrl ? opts.mediaUrl(src) : src, ph.dataset.name));
      });
      if (fm && fm.has && props && opts.properties !== false) tmp.prepend(propsTable(fm, inert));
      return document.adoptNode(tmp);
    }

    // Blocos ```vista: o resultado da consulta no lugar do bloco (na app; ver opts.renderView)
    async function fillViews(root, ctx) {
      if (!opts.renderView) return;
      for (const pre of [...root.querySelectorAll('pre.vista-src')]) {
        let node;
        try {
          node = await opts.renderView(pre.textContent.replace(/\n$/, ''), ctx);
        } catch (e) {
          node = document.createElement('div');
          node.className = 'vista vista-error';
          node.textContent = t('markdown.erroVista', { erro: String((e && e.message) || e) });
        }
        if (pre.dataset.line) node.dataset.line = pre.dataset.line;
        if (pre.parentNode) pre.replaceWith(node);
      }
    }

    // Notas embutidas: ![[Nota]] mostra a nota (ou só a secção, com ![[Nota#Título]]) dentro desta
    const EMBED_DEPTH = 3;
    async function fillEmbeds(root, chain) {
      for (const ph of [...root.querySelectorAll('span.embed-ph')]) {
        const target = ph.dataset.target || '';
        const [base, anchor] = splitAnchor(target);
        const r = resolver(target);
        let box;
        if (!opts.loadEmbed || !r || r.missing || !r.doc) {
          // Sem acesso a outras notas (página pública) ou inexistente: fica como ligação
          const label = anchor ? (base ? `${base} › ${anchor}` : anchor) : target;
          box = document.createElement(r && r.href ? 'a' : 'span');
          box.className = 'wikilink' + (!r || r.missing ? ' missing' : '');
          box.textContent = label;
          if (r && r.href) { box.href = r.href; box.dataset.wiki = r.path || target; }
          if (r && r.title) box.title = r.title;
          ph.replaceWith(box);
          continue;
        }
        box = document.createElement('div');
        box.className = 'embed';
        const head = document.createElement('a');
        head.className = 'wikilink embed-title';
        head.href = r.href;
        head.dataset.wiki = r.path || target;
        head.textContent = anchor ? `${nameOfPath(r.doc)} › ${anchor}` : nameOfPath(r.doc);
        const body = document.createElement('div');
        body.className = 'embed-body';
        box.append(head, body);
        const note = (msg) => { const p = document.createElement('p'); p.className = 'embed-note'; p.textContent = msg; body.append(p); };
        if (chain.includes(r.doc) || chain.length > EMBED_DEPTH) note(t(chain.includes(r.doc) ? 'markdown.jaEmbutida' : 'markdown.demasiadasEmbutidas'));
        else {
          let content = null;
          try { content = (await opts.loadEmbed(r.doc)).content; } catch { /* sem ligação */ }
          if (content == null) note(t('markdown.naoCarregou'));
          else {
            const part = anchor ? sectionOf(content, anchor) : content;
            if (part == null) note(t('markdown.semTitulo', { titulo: anchor }));
            else {
              const sub = build(part, { props: false });
              // O conteúdo embutido não pertence às linhas desta nota (scroll e índice)
              sub.querySelectorAll('[data-line]').forEach((n) => n.removeAttribute('data-line'));
              await fillEmbeds(sub, [...chain, r.doc]);
              body.append(...sub.childNodes);
            }
          }
        }
        // Sozinha num parágrafo: substitui o parágrafo (fica um bloco, com a linha de origem)
        const par = ph.parentElement;
        if (par && par.tagName === 'P' && par.childNodes.length === 1) {
          if (par.dataset.line) box.dataset.line = par.dataset.line;
          par.replaceWith(box);
        } else ph.replaceWith(box);
      }
    }
    const nameOfPath = (p) => p.slice(p.lastIndexOf('/') + 1);

    // Devolve um fragmento pronto a inserir (sanitizado, com notas embutidas e diagramas desenhados)
    // ctx.path: a nota que está a ser desenhada (não se embute a si própria)
    async function renderFragment(text, ctx = {}) {
      const tmp = build(text);
      await fillEmbeds(tmp, ctx.path ? [ctx.path] : []);
      await fillViews(tmp, ctx);
      await renderMermaid(tmp);
      return tmp;
    }

    return {
      renderFragment,
      valueNode,
      initMermaid,
      parse: (text) => md.parse(text, {})
    };
  }

  window.MarktonMarkdown = { create, externalImage, externalGen: () => externalGen, escapeHtml, pdfBox, PDF_SRC, headingsOf, findHeading, sectionOf, splitAnchor, outlineHeadings, fillOutline, activeHeading, markOutline, countWords, dueChip, copyCode, copyButton, blockText, bindCodeCopy };
})();
