'use strict';
// Child process entry: parse, then hand the graph back.
const { analyzeHere } = require('./analyze');
process.once('message', async ({ target, options }) => {
  let last = 0;
  const onProgress = (done, total) => { if (Date.now() - last > 150) { last = Date.now(); process.send({ progress: [done, total] }); } };
  let reply;
  try { reply = { model: await analyzeHere(target, { ...options, onProgress }) }; } catch (e) { reply = { error: e.message }; }
  process.send(reply, () => process.exit(0));
});
process.once('disconnect', () => process.exit(0));
