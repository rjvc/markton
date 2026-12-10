/* Markton: no assistente do primeiro arranque, o aviso de que a pasta de dados não está num volume persistente
 * (lib/persistencia.js). Num deploy novo (outro contentor), uma pasta assim volta vazia: a conta e as notas perdem-se.
 * Enquanto for assim, o assistente não cria a conta: mostra este ecrã, com o que fazer, e só passa com a escolha
 * explícita «Continuar só para testar» (que o servidor guarda na própria pasta de dados: num deploy novo o ecrã
 * volta). O aviso fica por cima dos passos seguintes. Fica num ficheiro à parte do assistente (public/js/configurar.js),
 * que só chama mostrar() antes do primeiro passo. */
(() => {
  'use strict';
  const { t } = MarktonI18n;
  const $ = (s) => document.querySelector(s);

  // dados: o que /api/configurar/estado diz ({ persistente, bloqueado }). Resolve quando o assistente pode seguir.
  function mostrar(dados) {
    if (!dados || dados.persistente) return Promise.resolve();
    $('#dadosAviso').hidden = false;
    if (!dados.bloqueado) return Promise.resolve();
    for (const el of document.querySelectorAll('.setup-pane')) el.hidden = el.dataset.passo !== 'dados';
    $('#setupLang').hidden = false;
    $('#setupStep').textContent = '';
    $('#setupTitle').textContent = t('dados.efemeroTitulo');
    document.title = t('dados.efemeroTitulo') + ' | Markton';
    $('#dadosAviso').hidden = true; // (o ecrã já o diz)
    return new Promise((resolve) => {
      const btn = $('#dadosContinuar');
      const caixa = $('#dadosErro');
      btn.focus();
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        caixa.hidden = true;
        try {
          const res = await fetch('/api/configurar/dados-efemeros', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: '{}' });
          if (!res.ok) {
            let msg = '';
            try { msg = (await res.json()).error; } catch { /* sem corpo */ }
            throw new Error(msg || t('login.erroEstado', { estado: String(res.status) }));
          }
          $('#dadosAviso').hidden = false;
          resolve();
        } catch (e) {
          btn.disabled = false;
          caixa.querySelector('span').textContent = e.message === 'Failed to fetch' ? t('login.semLigacao') : e.message;
          caixa.hidden = false;
        }
      });
    });
  }

  window.MarktonDadosEfemeros = { mostrar };
})();
