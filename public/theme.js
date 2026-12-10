/* Markton: aplica o tema antes do primeiro desenho (claro por omissão) e, na app instalada, bloqueia o zoom. Antes
 * disso, passa as chaves de quando a app se chamava Folha para os nomes novos (este é o primeiro script de todas as
 * páginas: a app, o login e as páginas públicas). */
(() => {
  // O que a app guarda neste browser (preferências, separadores, rascunhos, os contadores das notas cifradas…) estava
  // em chaves folha:* e passa para markton:*, no localStorage e no sessionStorage. Primeiro escreve-se a nova e só
  // depois se apaga a antiga: se o browser fechar a meio, a próxima página acaba. Se as duas existirem (um separador
  // ainda com a versão antiga voltou a escrever a antiga), vale a nova, salvo nos contadores das notas cifradas (a
  // defesa contra a reposição de versões antigas), que se juntam: fica o maior de cada nota; e salvo nas notas criadas
  // sem ligação que ainda não chegaram ao servidor (markton:pendentes), que também se juntam: as que só o separador
  // antigo tem entram (uma nota com o mesmo caminho nas duas fica com a do nome novo).
  const COUNTERS = 'markton:cifra-contadores';
  const PENDING = 'markton:pendentes';
  const asMap = (raw) => { try { const m = JSON.parse(raw); return m && typeof m === 'object' && !Array.isArray(m) ? m : {}; } catch { return {}; } };
  function mergeCounters(a, b) {
    const m = asMap(a);
    for (const [k, v] of Object.entries(asMap(b))) {
      const n = Number(v);
      if (Number.isSafeInteger(n) && n > 0 && !(Number(m[k]) >= n)) m[k] = n;
    }
    return JSON.stringify(m);
  }
  const mergePending = (a, b) => JSON.stringify({ ...asMap(b), ...asMap(a) });
  const merge = { [COUNTERS]: mergeCounters, [PENDING]: mergePending };
  for (const st of [() => localStorage, () => sessionStorage]) {
    let s;
    try { s = st(); } catch { continue; } // sem armazenamento
    let keys = [];
    try { keys = Object.keys(s).filter((k) => k.startsWith('folha:')); } catch { /* sem armazenamento */ }
    for (const old of keys) {
      try {
        const key = 'markton:' + old.slice(6);
        const value = s.getItem(old);
        const cur = s.getItem(key);
        if (value !== null) {
          const next = cur === null ? value : merge[key] ? merge[key](cur, value) : cur;
          if (next !== cur) s.setItem(key, next);
        }
        s.removeItem(old);
      } catch { /* armazenamento cheio ou indisponível: a antiga fica para a próxima */ }
    }
  }

  let t = 'light';
  const root = document.documentElement;
  try {
    // tema: claro, escuro ou automático (segue o sistema)
    const pref = localStorage.getItem('markton:tema');
    t = pref === 'dark' || (pref === 'auto' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    // cor de destaque (Definições → Aparência); sem atributo é o verde
    const cor = localStorage.getItem('markton:cor');
    if (['azul', 'vermelho', 'ambar', 'violeta', 'grafite'].includes(cor)) root.dataset.accent = cor;
    // tamanho da letra e largura do texto (Definições → Aparência)
    const scale = { pequena: '.92', grande: '1.1', 'muito-grande': '1.22' }[localStorage.getItem('markton:letra')];
    if (scale) root.style.setProperty('--text-scale', scale);
    const measure = { estreita: '680px', larga: '1040px' }[localStorage.getItem('markton:largura')];
    if (measure) root.style.setProperty('--measure', measure);
  } catch { /* sem armazenamento */ }
  root.dataset.theme = t;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = t === 'dark' ? '#121413' : '#F3F4F1';

  // Só na app instalada (PWA): sem zoom com dois dedos nem duplo toque. No browser normal o zoom fica (acessibilidade).
  const standalone = (window.matchMedia && (matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches)) || navigator.standalone === true;
  if (standalone) {
    root.classList.add('standalone');
    const vp = document.querySelector('meta[name="viewport"]');
    if (vp) vp.content = 'width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover';
    // iOS ignora user-scalable=no: impede o gesto de pinça diretamente
    document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
    document.addEventListener('touchmove', (e) => { if (e.touches && e.touches.length > 1) e.preventDefault(); }, { passive: false });
  }
})();
