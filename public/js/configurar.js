/* Markton: o assistente do primeiro arranque (sem conta). Os passos: o código de configuração (o que o servidor
 * escreveu nos registos), o utilizador e a password, o segundo fator (opcional), o backup (opcional) e a nota de
 * boas-vindas. A língua é a do browser (pt-* dá português, o resto inglês) e muda-se no rodapé. Os passos depois da
 * conta usam a API das Definições (/api/seguranca), já com a sessão; recarregar a página nesses passos volta ao segundo
 * fator. Fazer ou saltar o backup conclui o assistente no servidor: daí em diante, /configurar leva à app. */
(() => {
  'use strict';

  // Um browser que já usou o Markton neste endereço (antes de a pasta de dados ficar vazia) tem o service worker dessa
  // versão a servir os ficheiros dela: os textos (public/i18n/*.js) sem as chaves do assistente, que apareciam como
  // «configurar.passo». Neste servidor ainda não há conta, logo nada do que esse service worker guardou serve:
  // sai, com a cache da app e das bibliotecas, e a página volta a carregar, já da rede. Este ficheiro não está em
  // nenhuma cache antiga (/js/configurar.js é um endereço novo), por isso corre sempre a versão atual.
  const RECARREGOU = 'markton:configurar-sw';
  const sw = navigator.serviceWorker;
  if (sw && sw.controller) {
    let primeira = false; // (uma vez por separador: se o service worker não sair, segue-se assim mesmo)
    try { primeira = !sessionStorage.getItem(RECARREGOU); sessionStorage.setItem(RECARREGOU, '1'); } catch { /* sem sessionStorage: não recarrega */ }
    if (primeira) {
      (async () => {
        try { for (const r of await sw.getRegistrations()) await r.unregister(); } catch { /* ignorar */ }
        try { for (const k of await caches.keys()) if (/^(markton|folha)-(app|vendor)-/.test(k)) await caches.delete(k); } catch { /* ignorar */ }
        location.reload();
      })();
      return;
    }
  } else {
    try { sessionStorage.removeItem(RECARREGOU); } catch { /* ignorar */ }
  }

  const I18N = MarktonI18n;
  const { t } = I18N;
  I18N.aplicar();
  const $ = (s) => document.querySelector(s);

  const PASSOS = ['codigo', 'conta', 'seguranca', 'backup', 'fim'];
  const TITULOS = { codigo: 'configurar.codigoTitulo', conta: 'configurar.contaTitulo', seguranca: 'configurar.segurancaTitulo', backup: 'configurar.backupTitulo', fim: 'configurar.fimTitulo' };
  // A língua muda-se até a conta existir (mudar recarrega a página; depois disso, o assistente já não existe)
  const MUDA_LINGUA = new Set(['codigo', 'conta']);
  let pass = ''; // a password da conta acabada de criar: as Definições pedem-na para ligar o segundo fator
  let passMin = 12;

  function ir(passo) {
    for (const el of document.querySelectorAll('.setup-pane')) el.hidden = el.dataset.passo !== passo;
    $('#setupLang').hidden = !MUDA_LINGUA.has(passo);
    $('#setupTitle').textContent = t(TITULOS[passo]);
    $('#setupStep').textContent = t('configurar.passo', { atual: PASSOS.indexOf(passo) + 1, total: PASSOS.length });
    document.title = t(TITULOS[passo]) + ' | Markton';
    if (passo === 'seguranca') $('#mfaPassField').hidden = Boolean(pass);
    if (passo === 'backup') prepararBackup();
    const foco = document.querySelector(`.setup-pane[data-passo="${passo}"] input, .setup-pane[data-passo="${passo}"] button, .setup-pane[data-passo="${passo}"] a`);
    if (foco) foco.focus();
  }

  function erro(box, msg) {
    box.querySelector('span').textContent = msg || '';
    box.hidden = !msg;
  }
  function busy(btn, on, label) {
    btn.disabled = on;
    btn.classList.toggle('loading', on);
    if (label) btn.querySelector('.label').textContent = label;
  }
  async function pedir(method, url, body) {
    const res = await fetch(url, {
      method, credentials: 'same-origin', cache: 'no-store',
      ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
    });
    let data = null;
    try { data = await res.json(); } catch { /* sem corpo */ }
    return { res, data: data || {} };
  }
  // Para a API das Definições: devolve o JSON ou lança o erro com a mensagem do servidor
  async function api(method, url, body) {
    const { res, data } = await pedir(method, url, body);
    if (!res.ok) throw new Error(data.error || t('login.erroEstado', { estado: String(res.status) }));
    return data;
  }

  /* ---------- A língua (no rodapé) ---------- */

  // A escolhida fica guardada (como nas Definições) e vai no cookie para o servidor: a conta nasce nessa língua (a nota
  // de boas-vindas e a app). Voltar à língua do browser volta a «Automática».
  for (const l of I18N.LINGUAS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'link-btn';
    b.lang = l;
    b.dataset.lingua = l;
    b.textContent = I18N.NOMES[l];
    b.setAttribute('aria-pressed', String(l === I18N.lingua));
    b.addEventListener('click', () => {
      if (l === I18N.lingua) return;
      I18N.guardar(l === I18N.doBrowser() ? 'auto' : l);
      location.reload();
    });
    $('#setupLang').append(b);
  }

  /* ---------- 1. O código dos registos ---------- */

  const codeInput = $('#setupCode');
  codeInput.addEventListener('input', () => erro($('#codeError'), ''));
  $('#codeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const codigo = codeInput.value.trim();
    if (!codigo) { codeInput.focus(); return erro($('#codeError'), t('login.indicaCodigo')); }
    const btn = $('#codeSubmit');
    busy(btn, true);
    try {
      const { res, data } = await pedir('POST', '/api/configurar/codigo', { codigo });
      busy(btn, false);
      if (!res.ok) { codeInput.select(); return erro($('#codeError'), data.error || t('login.erroEstado', { estado: String(res.status) })); }
      ir('conta');
    } catch {
      busy(btn, false);
      erro($('#codeError'), t('login.semLigacao'));
    }
  });

  /* ---------- 2. O utilizador e a password ---------- */

  $('#accountForm').addEventListener('input', () => erro($('#accountError'), ''));
  $('#accountForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const user = $('#newUser').value.trim();
    const p1 = $('#newPass').value;
    const p2 = $('#newPass2').value;
    const box = $('#accountError');
    if (!user) { $('#newUser').focus(); return erro(box, t('erro.configurarUtilizador')); }
    if (p1.length < passMin) { $('#newPass').focus(); return erro(box, t('erro.configurarPasswordCurta')); }
    if (p1 !== p2) { $('#newPass2').focus(); return erro(box, t('configurar.passwordsDiferentes')); }
    const btn = $('#accountSubmit');
    busy(btn, true, t('configurar.aCriar'));
    try {
      const { res, data } = await pedir('POST', '/api/configurar/conta', { user, pass: p1 });
      busy(btn, false, t('configurar.criar'));
      if (!res.ok) {
        // (sem bilhete, ou o bilhete expirou: volta ao código, que é o que o servidor pede)
        if (data.restart) { ir('codigo'); return erro($('#codeError'), data.error); }
        return erro(box, data.error || t('login.erroEstado', { estado: String(res.status) }));
      }
      pass = p1;
      try { localStorage.setItem('markton:utilizador', user); } catch { /* ignorar */ }
      if (data.boasVindas) $('#finish').href = '/#' + encodeURIComponent(data.boasVindas);
      else $('#finish').querySelector('.label').textContent = t('configurar.fimAbrirApp');
      ir('seguranca');
    } catch {
      busy(btn, false, t('configurar.criar'));
      erro(box, t('login.semLigacao'));
    }
  });

  /* ---------- 3. O segundo fator (opcional): a API das Definições → Segurança ---------- */

  const mfaError = (m) => erro($('#mfaError'), m);
  // A password que as Definições pedem: a do passo da conta ou, depois de recarregar a página, a escrita aqui
  const senha = () => pass || $('#mfaPass').value;
  $('#mfaPass').addEventListener('input', () => mfaError(''));
  const webauthnOk = () => Boolean(window.PublicKeyCredential && navigator.credentials && window.isSecureContext);
  if (!webauthnOk()) $('#usePasskey').hidden = true;

  function mfaFeito(msg, codes) {
    $('#mfaPassField').hidden = true;
    $('#mfaChoices').hidden = true;
    $('#totpBox').hidden = true;
    $('#mfaSkip').hidden = true;
    $('#mfaOk').querySelector('span').textContent = msg;
    $('#mfaOk').hidden = false;
    if (codes) {
      $('#codesList').textContent = codes.join('\n');
      $('#codesBox').hidden = false;
      $('#mfaNext').textContent = t('app.seguranca.jaGuardei');
    }
    $('#mfaNext').hidden = false;
    $('#mfaNext').focus();
  }

  $('#useTotp').addEventListener('click', async () => {
    mfaError('');
    try {
      const data = await api('POST', '/api/seguranca/totp/iniciar', { pass: senha() });
      const qr = qrcode(0, 'M');
      qr.addData(data.uri);
      qr.make();
      $('#totpQr').innerHTML = qr.createSvgTag({ cellSize: 5, margin: 3, scalable: true }); // SVG gerado localmente a partir do URI
      $('#totpSecret').textContent = data.secret.replace(/(.{4})/g, '$1 ').trim();
      $('#mfaPassField').hidden = true;
      $('#mfaChoices').hidden = true;
      $('#totpBox').hidden = false;
      $('#totpCode').focus();
    } catch (e) { mfaError(e.message); }
  });
  async function ativarTotp() {
    const btn = $('#totpSubmit');
    busy(btn, true);
    mfaError('');
    try {
      const r = await api('POST', '/api/seguranca/totp/ativar', { code: $('#totpCode').value.trim() });
      busy(btn, false);
      mfaFeito(t('app.seguranca.totpAtivada'), r.recovery);
    } catch (e) { busy(btn, false); mfaError(e.message); $('#totpCode').select(); }
  }
  $('#totpSubmit').addEventListener('click', ativarTotp);
  $('#totpCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') ativarTotp(); });

  const toBuf = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0)).buffer;
  const toB64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  $('#usePasskey').addEventListener('click', async () => {
    mfaError('');
    try {
      const o = await api('POST', '/api/seguranca/passkeys/opcoes', { pass: senha() });
      const cred = await navigator.credentials.create({
        publicKey: {
          challenge: toBuf(o.challenge), rp: o.rp,
          user: { id: toBuf(o.user.id), name: o.user.name, displayName: o.user.displayName },
          pubKeyCredParams: o.pubKeyCredParams, timeout: o.timeout, attestation: o.attestation,
          authenticatorSelection: o.authenticatorSelection, ...(o.hints ? { hints: o.hints } : {}),
          excludeCredentials: o.excludeCredentials.map((c) => ({ type: 'public-key', id: toBuf(c.id) }))
        }
      });
      const r = await api('POST', '/api/seguranca/passkeys', {
        name: t('configurar.passkeyNome'),
        transports: typeof cred.response.getTransports === 'function' ? cred.response.getTransports() : [],
        credential: { attestationObject: toB64u(cred.response.attestationObject), clientDataJSON: toB64u(cred.response.clientDataJSON) }
      });
      mfaFeito(t('app.seguranca.passkeyAdicionada'), r.recovery);
    } catch (e) {
      if (e && e.name === 'NotAllowedError') mfaError(t('app.seguranca.cancelada'));
      else mfaError((e && e.message) || t('app.seguranca.passkeyFalhou'));
    }
  });

  $('#codesCopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('#codesList').textContent); $('#codesCopy').textContent = t('app.seguranca.codigosCopiados'); } catch { mfaError(t('app.seguranca.naoCopiou')); }
  });
  $('#codesDownload').addEventListener('click', () => {
    const blob = new Blob([t('app.seguranca.ficheiroCodigosTitulo') + '\n\n' + $('#codesList').textContent + '\n'], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = t('app.seguranca.ficheiroCodigos');
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  const depoisDaSeguranca = () => { pass = ''; $('#mfaPass').value = ''; ir('backup'); };
  $('#mfaNext').addEventListener('click', depoisDaSeguranca);
  $('#mfaSkip').addEventListener('click', depoisDaSeguranca);

  /* ---------- 4. O backup (opcional): o repositório git, com a API das Definições (/api/backup/config) ---------- */

  // O token só se escreve: o servidor guarda-o e nunca o devolve. Configurado no ambiente do servidor, só se avisa.
  let backupEditavel = true;
  async function prepararBackup() {
    try {
      const c = await api('GET', '/api/backup/config');
      backupEditavel = c.editavel;
      $('#backupEnv').hidden = c.editavel;
      $('#backupPrivado').hidden = !c.privados;
      $('#backupFields').hidden = !c.editavel;
      $('#backupTest').hidden = !c.fonte && !c.editavel;
      if (c.url && !$('#backupUrl').value) $('#backupUrl').value = c.url;
    } catch { /* fica o formulário */ }
  }
  const backupBox = () => { erro($('#backupError'), ''); $('#backupOk').hidden = true; };
  const backupPedido = () => {
    const url = $('#backupUrl').value.trim();
    const token = $('#backupToken').value;
    return url ? { url, ...(token ? { token } : {}) } : {};
  };
  for (const id of ['#backupUrl', '#backupToken']) $(id).addEventListener('input', backupBox);
  $('#backupTest').addEventListener('click', async () => {
    backupBox();
    const btn = $('#backupTest');
    const body = backupEditavel ? backupPedido() : {};
    if (backupEditavel && !body.url) { $('#backupUrl').focus(); return erro($('#backupError'), t('app.restauroGit.semUrl')); }
    busy(btn, true);
    try {
      const r = await api('POST', '/api/backup/config/testar', body);
      $('#backupOk').querySelector('span').textContent = t('app.backupGit.ligacaoOk', { n: r.ramos });
      $('#backupOk').hidden = false;
    } catch (e) { erro($('#backupError'), e.message); }
    busy(btn, false);
  });
  // O último passo, feito ou saltado: o servidor marca o assistente como concluído (a partir daí, /configurar leva à
  // app e a API dele deixa de existir). Sem ligação, o passo final aparece na mesma.
  async function concluir() {
    try { await pedir('POST', '/api/configurar/concluir', {}); } catch { /* ignorar */ }
    ir('fim');
  }
  $('#backupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    backupBox();
    if (!backupEditavel) return concluir();
    const body = backupPedido();
    if (!body.url) { $('#backupUrl').focus(); return erro($('#backupError'), t('app.restauroGit.semUrl')); }
    const btn = $('#backupSave');
    busy(btn, true);
    try {
      await api('POST', '/api/backup/config', body);
      $('#backupToken').value = '';
      busy(btn, false);
      return concluir();
    } catch (err) { erro($('#backupError'), err.message); }
    busy(btn, false);
  });
  $('#backupSkip').addEventListener('click', concluir);

  /* ---------- Arranque: em que passo estamos ---------- */

  (async () => {
    let passo = 'codigo';
    let dados = null;
    try {
      const { res, data } = await pedir('GET', '/api/configurar/estado');
      if (res.ok) {
        passMin = data.passMin || passMin;
        dados = data.dados;
        // (este browser já trocou o código por um bilhete: falta a conta)
        if (data.passo === 'conta') passo = 'conta';
        // (a conta já existe, criada nesta sessão, e a página foi recarregada: continua no segundo fator)
        if (data.passo === 'seguranca') {
          passo = 'seguranca';
          if (data.boasVindas) $('#finish').href = '/#' + encodeURIComponent(data.boasVindas);
          else $('#finish').querySelector('.label').textContent = t('configurar.fimAbrirApp');
        }
      }
    } catch { /* fica o passo do código */ }
    // Sem volume persistente: o aviso, e o ecrã que só deixa seguir com a escolha explícita (public/js/configurar-dados.js)
    await window.MarktonDadosEfemeros.mostrar(dados);
    ir(passo);
  })();
})();
