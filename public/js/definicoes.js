/* Markton: o registo das Definições. As secções e as opções de cada uma estão aqui e só aqui:
 * a página das Definições desenha as linhas a partir deste registo (o nome e a descrição de cada linha vêm daqui),
 * e a pesquisa das Definições e os comandos («Definições: Tema») procuram nele.
 *
 * Uma opção nova: junta-se à secção, aqui, e desenha-se com setRow / secRow / optSection / mark (public/app.js),
 * que só aceitam ids deste registo. Assim entra sozinha na pesquisa; uma linha desenhada sem passar pelo registo
 * faz falhar test/e2e/definicoes-pesquisa.spec.js.
 *
 * Os textos estão em public/i18n (chaves def.<id>.label, .desc, .linha e .chaves, e def.seccao.<id>), na língua da
 * app; a pesquisa procura também nos da outra língua (quem escreve "dark" numa app em português encontra o Tema).
 * Cada opção: id (único em todo o registo), label (o nome na pesquisa), desc (descrição, também pesquisada),
 * chaves (sinónimos e outras palavras por que se procura) e, quando é preciso:
 *   linha   - a linha tem um título próprio na página, diferente do label (ex.: «Carregar» dentro de «Imagens de outros sites»)
 *   quando  - só existe nessa condição (ver QUANDO); fora dela não aparece na pesquisa
 *   recurso - a opção a destacar quando esta não está na página (ex.: os códigos de recuperação antes de haver 2FA)
 * O mesmo ficheiro serve o browser (window.MarktonDefinicoes) e os testes (require); paraLingua(l) dá o registo noutra
 * língua (os testes usam-no). */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = node ? factory(require('./i18n.js')) : factory(root.MarktonI18n);
  if (node) module.exports = api;
  else root.MarktonDefinicoes = api;
})(typeof self !== 'undefined' ? self : this, (I18N) => {
  'use strict';

  // largo: ecrã de computador (lista ao lado); rato: computador com rato (lista ao lado e sem ecrã de toque);
  // painel: ecrã onde cabe o painel «Sobre esta nota»; auth: servidor com login
  const QUANDO = ['largo', 'rato', 'painel', 'auth'];

  // A estrutura: secções, opções, ícones e condições (os textos vêm das traduções)
  const ESTRUTURA = [
    { id: 'aparencia', icon: 'i-moon', opcoes: [{ id: 'tema' }, { id: 'cor' }, { id: 'letra' }, { id: 'largura' }, { id: 'lingua' }] },
    { id: 'editor', icon: 'i-edit', opcoes: [
      { id: 'modo', linha: true }, { id: 'menu-inserir' }, { id: 'barra-formatacao', quando: 'rato' },
      { id: 'scroll', quando: 'largo' }, { id: 'imagens', linha: true }, { id: 'ao-abrir', linha: true }, // i18n: fixo (ids)
      { id: 'bloqueio-cifradas', linha: true }, { id: 'ordenar', linha: true }, { id: 'lista', linha: true, quando: 'largo' },
      { id: 'painel-nota', quando: 'painel' }
    ] },
    { id: 'modelos', icon: 'i-template', opcoes: [{ id: 'pasta-modelos' }, { id: 'pasta-diario' }, { id: 'modelo-diario' }] }, // i18n: fixo (ids)
    { id: 'espacos', icon: 'i-space', opcoes: [{ id: 'pastas-espaco' }] },
    { id: 'seguranca', icon: 'i-shield', opcoes: [
      { id: 'password', linha: true, quando: 'auth' }, { id: 'dois-passos' }, { id: 'passkeys', recurso: 'dois-passos' },
      { id: 'recuperacao', recurso: 'dois-passos' }, { id: 'dispositivos' }
    ] },
    { id: 'partilhas', icon: 'i-share', opcoes: [{ id: 'partilhas' }] },
    { id: 'sessoes', icon: 'i-key', opcoes: [{ id: 'sessoes-ativas' }, { id: 'sair' }] },
    { id: 'integracoes', icon: 'i-plug', opcoes: [
      { id: 'documentacao', linha: true, quando: 'auth' }, { id: 'tokens' }, { id: 'claude-code', recurso: 'tokens' },
      { id: 'mcp', recurso: 'tokens' }, { id: 'api-rest', recurso: 'tokens' }
    ] },
    { id: 'dados', icon: 'i-archive', opcoes: [
      { id: 'backup-zip' }, { id: 'restaurar' }, { id: 'restaurar-git' }, { id: 'backup-git' }, { id: 'importar', linha: true }, { id: 'espaco' }, { id: 'media', recurso: 'espaco' }
    ] },
    { id: 'sem-ligacao', icon: 'i-cloud', opcoes: [{ id: 'estado-ligacao' }, { id: 'por-enviar' }, { id: 'copia-offline' }, { id: 'guardado', linha: true }] },
    { id: 'lixo', icon: 'i-trash', opcoes: [{ id: 'lixo' }] },
    { id: 'atalhos', icon: 'i-keyboard', opcoes: [{ id: 'atalhos' }] },
    { id: 'sobre', icon: 'i-info', opcoes: [{ id: 'versao' }, { id: 'servidor', recurso: 'versao' }, { id: 'esta-app' }] }
  ];

  // As chaves das traduções de uma opção (a da língua tem chaves próprias: lingua.*)
  const chaveDe = (id, campo) => (id === 'lingua' ? { label: 'lingua.titulo', desc: 'lingua.desc', chaves: 'lingua.chaves' }[campo] : `def.${id}.${campo}`);
  const lista = (s) => String(s).split(',').map((x) => x.trim()).filter(Boolean);
  // Os textos de uma opção numa língua
  function textos(t, s, o) {
    return {
      label: t(chaveDe(o.id, 'label')),
      ...(o.linha ? { linha: t(chaveDe(o.id, 'linha')) } : {}),
      desc: t(chaveDe(o.id, 'desc')),
      chaves: lista(t(chaveDe(o.id, 'chaves'))),
      seccao: t('def.seccao.' + s.id)
    };
  }

  // Sem acentos nem maiúsculas
  const dobrar = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  // O registo numa língua: SECCOES ({ id, label, icon, opcoes }) e o índice da pesquisa, com uma entrada por opção,
  // já com a secção e os textos prontos a comparar. Os textos da outra língua também contam, como sinónimos.
  function construir(lingua) {
    const tr = I18N.criar(lingua);
    const outra = I18N.criar(I18N.LINGUAS.find((l) => l !== tr.lingua));
    const SECCOES = ESTRUTURA.map((s) => ({
      id: s.id, label: tr.t('def.seccao.' + s.id), icon: s.icon,
      opcoes: s.opcoes.map((o) => {
        const { seccao, ...txt } = textos(tr.t, s, o);
        return { ...o, ...txt };
      })
    }));
    const INDICE = SECCOES.flatMap((seccao, i) => seccao.opcoes.map((o, j) => {
      const x = textos(outra.t, ESTRUTURA[i], ESTRUTURA[i].opcoes[j]);
      return {
        ...o,
        seccao: { id: seccao.id, label: seccao.label, icon: seccao.icon },
        // [texto, peso, aceita a meio de uma palavra]
        campos: [
          [dobrar(o.label), 100, true],
          ...(o.linha ? [[dobrar(o.linha), 90, true]] : []),
          ...o.chaves.map((c) => [dobrar(c), 60, false]),
          [dobrar(x.label), 60, false],
          ...(x.linha ? [[dobrar(x.linha), 60, false]] : []),
          ...x.chaves.map((c) => [dobrar(c), 60, false]),
          [dobrar(seccao.label), 40, false],
          [dobrar(x.seccao), 40, false],
          [dobrar(o.desc), 20, false],
          [dobrar(x.desc), 20, false]
        ]
      };
    }));
    const POR_ID = new Map(INDICE.map((o) => [o.id, o]));
    const opcoes = () => INDICE;
    const opcao = (id) => POR_ID.get(id) || null;
    // As opções que correspondem à pesquisa, da melhor para a pior (as empatadas ficam pela ordem das secções)
    const procurar = (texto, lista = INDICE) => lista
      .map((o, k) => ({ o, k, p: pontuar(texto, o) }))
      .filter((r) => r.p > 0)
      .sort((a, b) => b.p - a.p || a.k - b.k)
      .map((r) => r.o);
    return { lingua: tr.lingua, SECCOES, QUANDO, opcoes, opcao, procurar, pontuar, dobrar };
  }

  const LETRA = /[a-z0-9]/;
  // Quanto vale um termo num texto: 1 no início de uma palavra, 0,5 a meio (só onde se aceita), 0 se não está
  function vale(texto, termo, aMeio) {
    let melhor = 0;
    for (let i = texto.indexOf(termo); i >= 0; i = texto.indexOf(termo, i + 1)) {
      if (i === 0 || !LETRA.test(texto[i - 1])) return 1;
      if (aMeio) melhor = 0.5;
    }
    return melhor;
  }

  // Pontos de uma opção para uma pesquisa (0 = não corresponde). Todas as palavras escritas têm de aparecer
  // no nome, nos sinónimos, na secção ou na descrição; o nome vale mais do que um sinónimo, e este mais do que a descrição.
  function pontuar(texto, o) {
    const q = dobrar(texto).trim();
    const termos = q.split(/\s+/).filter(Boolean);
    if (!termos.length) return 0;
    let total = 0;
    for (const termo of termos) {
      let melhor = 0;
      for (const [campo, peso, aMeio] of o.campos) melhor = Math.max(melhor, peso * vale(campo, termo, aMeio));
      if (!melhor) return 0;
      total += melhor;
    }
    const nome = o.campos[0][0];
    return total / termos.length + (nome === q ? 60 : nome.startsWith(q) ? 30 : 0);
  }

  const registos = new Map();
  // O registo noutra língua (o da app é o da língua atual)
  function paraLingua(lingua) {
    const l = I18N.criar(lingua).lingua;
    if (!registos.has(l)) registos.set(l, construir(l));
    return registos.get(l);
  }
  return { ...paraLingua(I18N.lingua), paraLingua };
});
