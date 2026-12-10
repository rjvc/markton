/* Markton: página de login (password e segundo fator) */
(() => {
  'use strict';
  const { t } = MarktonI18n;
  MarktonI18n.aplicar();
  const $ = (s) => document.querySelector(s);
  const form = $('#loginForm');
  const user = $('#user');
  const pass = $('#pass');
  const submit = $('#submit');
  const error = $('#error');
  const errorText = $('#errorText');
  const toggle = $('#passToggle');
  const caps = $('#caps');
  const mfaForm = $('#mfaForm');
  const code = $('#code');
  const codeSubmit = $('#codeSubmit');
  const passkeyBtn = $('#passkeyBtn');
  let ticket = null;
  let recoveryMode = false;

  const remember = $('#remember');
  try {
    const last = localStorage.getItem('markton:utilizador'); if (last) user.value = last;
    remember.checked = localStorage.getItem('markton:lembrar') === '1';
  } catch { /* ignorar */ }
  (user.value ? pass : user).focus();
  remember.addEventListener('change', () => { try { localStorage.setItem('markton:lembrar', remember.checked ? '1' : '0'); } catch { /* ignorar */ } });

  function showError(box, text, msg) {
    text.textContent = msg;
    box.hidden = !msg;
    const f = box.closest('form, .unlock'); // o ecrã de desbloqueio não é um formulário
    if (!f) return;
    f.classList.toggle('shake', Boolean(msg));
    if (msg) setTimeout(() => f.classList.remove('shake'), 400);
  }
  const loginError = (m) => showError(error, errorText, m);
  const mfaError = (m) => showError($('#mfaError'), $('#mfaErrorText'), m);

  function busy(btn, on, label) {
    btn.disabled = on;
    btn.classList.toggle('loading', on);
    if (label) btn.querySelector('.label').textContent = label;
  }

  async function post(url, body) {
    const res = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      credentials: 'same-origin', cache: 'no-store'
    });
    let data = null;
    try { data = await res.json(); } catch { /* sem corpo */ }
    return { res, data: data || {} };
  }

  function done() {
    try { localStorage.setItem('markton:utilizador', user.value.trim()); } catch { /* ignorar */ }
    location.replace('/' + location.hash);
  }

  toggle.addEventListener('click', () => {
    const show = pass.type === 'password';
    pass.type = show ? 'text' : 'password';
    toggle.setAttribute('aria-pressed', String(show));
    toggle.setAttribute('aria-label', t(show ? 'login.esconderPassword' : 'login.mostrarPassword'));
    toggle.title = toggle.getAttribute('aria-label');
    toggle.querySelector('use').setAttribute('href', show ? '#i-eye-off' : '#i-eye');
    pass.focus();
  });

  const capsCheck = (e) => { if (e.getModifierState) caps.hidden = !e.getModifierState('CapsLock'); };
  pass.addEventListener('keydown', capsCheck);
  pass.addEventListener('keyup', capsCheck);
  pass.addEventListener('blur', () => { caps.hidden = true; });
  [user, pass].forEach((el) => el.addEventListener('input', () => { el.removeAttribute('aria-invalid'); if (!error.hidden) loginError(''); }));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    loginError('');
    const u = user.value.trim();
    if (!u) { user.setAttribute('aria-invalid', 'true'); user.focus(); return loginError(t('login.indicaUtilizador')); }
    if (!pass.value) { pass.setAttribute('aria-invalid', 'true'); pass.focus(); return loginError(t('login.indicaPassword')); }
    busy(submit, true, t('login.aEntrar'));
    try {
      const { res, data } = await post('/api/login', { user: u, pass: pass.value, lembrar: remember.checked });
      if (!res.ok) {
        pass.value = '';
        pass.setAttribute('aria-invalid', 'true');
        busy(submit, false, t('login.entrar'));
        pass.focus();
        return loginError(data.error || t('login.erroEstado', { estado: String(res.status) }));
      }
      if (data.mfa) return startMfa(data);
      done();
    } catch {
      busy(submit, false, t('login.entrar'));
      loginError(t('login.semLigacao'));
    }
  });

  /* ---------- Segundo passo ---------- */

  const webauthnOk = () => Boolean(window.PublicKeyCredential && navigator.credentials && window.isSecureContext);

  function setRecovery(on) {
    recoveryMode = on;
    $('#codeLabel').textContent = t(on ? 'login.codigoRecuperacao' : 'login.codigoApp');
    code.placeholder = on ? 'abcd-efgh-ijkl-mnop' : '123456';
    code.inputMode = on ? 'text' : 'numeric';
    code.autocomplete = on ? 'off' : 'one-time-code';
    $('#useRecovery').textContent = t(on ? 'login.usarApp' : 'login.usarRecuperacao');
    code.value = '';
    mfaError('');
    code.focus();
  }

  function startMfa(data) {
    ticket = data.ticket;
    const m = data.methods || {};
    form.hidden = true;
    mfaForm.hidden = false;
    const canPasskey = m.passkey && webauthnOk();
    passkeyBtn.hidden = !canPasskey;
    $('#mfaOr').hidden = !(canPasskey && (m.totp || m.recovery));
    $('#codeField').hidden = !(m.totp || m.recovery);
    codeSubmit.hidden = $('#codeField').hidden;
    $('#useRecovery').hidden = !m.recovery || !m.totp;
    const hint = t(canPasskey ? 'login.dicaPasskey' : m.totp ? 'login.dicaApp' : 'login.dicaRecuperacao');
    $('#mfaHint').textContent = data.bloqueio ? t('login.dicaBloqueio', { dica: hint }) : hint;
    setRecovery(!m.totp && m.recovery);
    if (canPasskey) passkeyBtn.focus(); else code.focus();
  }

  function back() {
    ticket = null;
    mfaForm.hidden = true;
    form.hidden = false;
    pass.value = '';
    busy(submit, false, t('login.entrar'));
    pass.focus();
  }

  mfaForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = code.value.trim();
    if (!v) return mfaError(t('login.indicaCodigo'));
    busy(codeSubmit, true, t('login.aConfirmar'));
    try {
      const { res, data } = await post('/api/login/codigo', { ticket, code: v });
      if (!res.ok) {
        busy(codeSubmit, false, t('comum.confirmar'));
        if (data.restart) { back(); return loginError(data.error); }
        code.select();
        return mfaError(data.error || t('login.erroEstado', { estado: String(res.status) }));
      }
      if (data.recoveryLeft !== undefined) {
        try { sessionStorage.setItem('markton:aviso', t('login.recuperacaoUsada', { n: data.recoveryLeft })); } catch { /* ignorar */ }
      }
      done();
    } catch {
      busy(codeSubmit, false, t('comum.confirmar'));
      mfaError(t('login.semLigacao'));
    }
  });
  code.addEventListener('input', () => {
    if (!$('#mfaError').hidden) mfaError('');
    if (!recoveryMode && /^\d{6}$/.test(code.value.trim())) mfaForm.requestSubmit();
  });

  const toBuf = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0)).buffer;
  const toB64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  const allowList = (list) => (list || []).map((c) => ({ type: 'public-key', id: toBuf(c.id), ...(c.transports ? { transports: c.transports } : {}) }));

  async function usePasskey() {
    mfaError('');
    busy(passkeyBtn, true, t('login.aAguardarPasskey'));
    try {
      const { res, data: opts } = await post('/api/login/passkey/opcoes', { ticket });
      if (!res.ok) { if (opts.restart) { back(); return loginError(opts.error); } throw new Error(opts.error); }
      const cred = await navigator.credentials.get({
        publicKey: {
          challenge: toBuf(opts.challenge), rpId: opts.rpId, timeout: opts.timeout, userVerification: opts.userVerification,
          allowCredentials: allowList(opts.allowCredentials), ...(opts.hints ? { hints: opts.hints } : {})
        }
      });
      const r = cred.response;
      const { res: res2, data } = await post('/api/login/passkey', {
        ticket,
        credential: { id: cred.id, authenticatorData: toB64u(r.authenticatorData), clientDataJSON: toB64u(r.clientDataJSON), signature: toB64u(r.signature) }
      });
      if (!res2.ok) { if (data.restart) { back(); return loginError(data.error); } throw new Error(data.error || t('login.erroEstado', { estado: String(res2.status) })); }
      done();
    } catch (e) {
      busy(passkeyBtn, false, t('login.usarPasskey'));
      if (e && e.name === 'NotAllowedError') mfaError(t('login.passkeyCancelada'));
      else mfaError((e && e.message) || t('login.passkeyFalhou'));
    }
  }

  passkeyBtn.addEventListener('click', usePasskey);

  /* ---------- Dispositivo lembrado: entrar só com passkey ---------- */

  const unlockView = $('#unlockView');
  const unlockBtn = $('#unlockBtn');
  const unlockError = (m) => showError($('#unlockError'), $('#unlockErrorText'), m);

  function showPasswordForm() {
    unlockView.hidden = true;
    form.hidden = false;
    (user.value ? pass : user).focus();
  }

  async function unlock() {
    unlockError('');
    busy(unlockBtn, true, t('login.aAguardarPasskey'));
    try {
      const { res, data: opts } = await post('/api/login/passkey/opcoes', { dispositivo: true });
      if (!res.ok) { showPasswordForm(); return loginError(opts.error || t('login.entraComPassword')); }
      const cred = await navigator.credentials.get({
        publicKey: {
          challenge: toBuf(opts.challenge), rpId: opts.rpId, timeout: opts.timeout, userVerification: opts.userVerification,
          allowCredentials: allowList(opts.allowCredentials), ...(opts.hints ? { hints: opts.hints } : {})
        }
      });
      const r = cred.response;
      const { res: res2, data } = await post('/api/login/passkey', {
        dispositivo: true,
        credential: { id: cred.id, authenticatorData: toB64u(r.authenticatorData), clientDataJSON: toB64u(r.clientDataJSON), signature: toB64u(r.signature) }
      });
      if (!res2.ok) {
        if (data.restart) { showPasswordForm(); return loginError(data.error); }
        throw new Error(data.error || t('login.erroEstado', { estado: String(res2.status) }));
      }
      done();
    } catch (e) {
      busy(unlockBtn, false, t('login.entrarPasskey'));
      if (e && e.name === 'NotAllowedError') unlockError(t('login.desbloqueioCancelado'));
      else unlockError((e && e.message) || t('login.passkeyFalhou'));
    }
  }
  unlockBtn.addEventListener('click', unlock);
  $('#usePassword').addEventListener('click', showPasswordForm);

  // A página começa escondida (classe "checking") até se saber se é mesmo preciso entrar
  const reveal = () => {
    if (!document.body.classList.contains('checking')) return;
    document.body.classList.remove('checking');
    if (!unlockView.hidden) unlockBtn.focus(); else if (!form.hidden) (user.value ? pass : user).focus();
  };
  // Já há sessão (chegou-se ao login porque o cookie não veio na navegação, ver /api/login/estado): segue para a
  // app. Só uma vez de cada vez: a marca é apagada pela app ao abrir; se em vez disso se voltar a cair aqui
  // (a app mandou outra vez para o login), fica o login normal em vez de andar às voltas.
  function alreadyIn() {
    const KEY = 'markton:salto';
    try {
      if (Date.now() - Number(sessionStorage.getItem(KEY) || 0) < 10000) return false;
      sessionStorage.setItem(KEY, String(Date.now()));
    } catch { return false; }
    location.replace('/' + location.hash);
    return true;
  }
  (async () => {
    try {
      const res = await fetch('/api/login/estado', { credentials: 'same-origin', cache: 'no-store' });
      const st = await res.json();
      if (st.session && alreadyIn()) return;
      if (st.device && webauthnOk()) {
        $('#unlockTitle').textContent = st.user ? t('login.bemVindoNome', { nome: st.user }) : t('login.bemVindo');
        form.hidden = true;
        unlockView.hidden = false;
      }
    } catch { /* fica o formulário normal */ }
    reveal();
  })();
  setTimeout(reveal, 1500); // sem resposta do servidor, mostra o formulário
  $('#useRecovery').addEventListener('click', () => setRecovery(!recoveryMode));
  $('#mfaBack').addEventListener('click', back);
})();
