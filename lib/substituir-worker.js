'use strict';
// Fio à parte para as expressões regulares de "Substituir em todas as notas" (ver runInWorker em substituir.js)
const { parentPort, workerData } = require('node:worker_threads');
const { compute } = require('./substituir');

try {
  parentPort.postMessage({ result: compute(workerData.opts, workerData.docs, workerData.apply) });
} catch (e) {
  // os erros para quem usa a app (400) passam com a chave do texto (lib/erro.js); os outros seguem como erro do fio
  if (!e || !e.status || !e.chave) throw e;
  parentPort.postMessage({ error: { status: e.status, chave: e.chave, params: e.params } });
}
