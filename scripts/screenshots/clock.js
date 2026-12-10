'use strict';
// Carregado antes do servidor nas capturas (node --require): o relógio do servidor começa em MARKTON_DEMO_NOW e anda
// a partir daí, como o do browser. Assim o que o servidor data (o fim da sessão, por exemplo) é igual em cada execução.
const RealDate = Date;
const offset = Number(process.env.MARKTON_DEMO_NOW) - RealDate.now();
class DemoDate extends RealDate {
  constructor(...args) { super(...(args.length ? args : [RealDate.now() + offset])); }
  static now() { return RealDate.now() + offset; }
}
globalThis.Date = DemoDate;
