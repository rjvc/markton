/* Markton: o assistente do primeiro arranque (sem conta). Os passos: a língua, o código de configuração (o que o
 * servidor escreveu nos registos), o utilizador e a password, o segundo fator (opcional), o backup (opcional) e a
 * nota de boas-vindas. Os passos depois da conta usam a API das Definições (/api/seguranca), já com a sessão. */
(() => {
  'use strict';
  const I18N = MarktonI18n;
  const { t } = I18N;
  I18N.aplicar();
  const $ = (s) => document.querySelector(s);

  const PASSOS = ['lingua', 'codigo', 'conta', 'seguranca', 'backup', 'fim'];
  const TITULOS = { lingua: 'configurar.linguaTitulo', codigo: 'configurar.codigoTitulo', conta: 'configurar.contaTitulo', seguranca: 'configurar.segurancaTitulo', backup: 'configurar.backupTitulo', fim: 'configurar.fimTitulo' };
  const GUARDADO = 'markton:configurar'; // o passo depois de mudar de língua (a página recarrega)
  let pass = ''; // a password da conta acabada de criar: as Definições pedem-na para ligar o segundo fator
  let passMin = 12;

  function ir(passo) {
    for (const el of document.querySelectorAll('.setup-pane')) el.hidden = el.dataset.passo !== passo;
    $('#setupTitle').textContent = t(TITULOS[passo]);
    $('#setupStep').textContent = t('configurar.passo', { atual: PASSOS.indexOf(passo) + 1, total: PASSOS.length });
    document.title = t(TITULOS[passo]) + ' | Markton';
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

  /* ---------- 1. A língua ---------- */

  for (const l of I18N.LINGUAS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn login-submit' + (l === I18N.lingua ? ' primary' : '');
    b.lang = l;
    b.dataset.lingua = l;
    b.textContent = I18N.NOMES[l];
    b.addEventListener('click', () => {
      try { sessionStorage.setItem(GUARDADO, 'codigo'); } catch { /* ignorar */ }
      if (l === I18N.lingua && I18N.preferencia() === l) return ir('codigo');
      I18N.guardar(l);
      location.reload();
    });
    $('#langChoices').append(b);
  }

  /* ---------- 2. O código dos registos ---------- */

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

  /* ---------- 3. O utilizador e a password ---------- */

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
      try { localStorage.setItem('markton:utilizador', user); sessionStorage.removeItem(GUARDADO); } catch { /* ignorar */ }
      if (data.boasVindas) $('#finish').href = '/#' + encodeURIComponent(data.boasVindas);
      else $('#finish').querySelector('.label').textContent = t('configurar.fimAbrirApp');
      ir('seguranca');
    } catch {
      busy(btn, false, t('configurar.criar'));
      erro(box, t('login.semLigacao'));
    }
  });

  /* ---------- 4. O segundo fator (opcional): a API das Definições → Segurança ---------- */

  const mfaError = (m) => erro($('#mfaError'), m);
  const webauthnOk = () => Boolean(window.PublicKeyCredential && navigator.credentials && window.isSecureContext);
  if (!webauthnOk()) $('#usePasskey').hidden = true;

  function mfaFeito(msg, codes) {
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
      const data = await api('POST', '/api/seguranca/totp/iniciar', { pass });
      const qr = qrcode(0, 'M');
      qr.addData(data.uri);
      qr.make();
      $('#totpQr').innerHTML = qr.createSvgTag({ cellSize: 5, margin: 3, scalable: true }); // SVG gerado localmente a partir do URI
      $('#totpSecret').textContent = data.secret.replace(/(.{4})/g, '$1 ').trim();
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
      const o = await api('POST', '/api/seguranca/passkeys/opcoes', { pass });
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
  const depoisDaSeguranca = () => { pass = ''; ir('backup'); };
  $('#mfaNext').addEventListener('click', depoisDaSeguranca);
  $('#mfaSkip').addEventListener('click', depoisDaSeguranca);

  /* ---------- 5. O backup (opcional): configura-se nas Definições → Dados e backup ---------- */

  $('#backupSkip').addEventListener('click', () => ir('fim'));

  /* ---------- Arranque: em que passo estamos ---------- */

  (async () => {
    let passo = 'lingua';
    try { if (sessionStorage.getItem(GUARDADO) === 'codigo') passo = 'codigo'; } catch { /* ignorar */ }
    try {
      const { res, data } = await pedir('GET', '/api/configurar/estado');
      if (res.ok) {
        passMin = data.passMin || passMin;
        // (este browser já trocou o código por um bilhete: falta a conta)
        if (data.passo === 'conta') passo = 'conta';
      }
    } catch { /* fica o passo da língua */ }
    ir(passo);
  })();
})();
