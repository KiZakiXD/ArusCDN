#!/usr/bin/env node
/* ArusCDN — by @kizakixd (github.com/KiZakiXD · instagram @iamkizakixd · telegram @kizakixd) */
import { createArus } from '../edge/server.mjs';
import { Store } from '../core/store.mjs';

const command = process.argv[2] ?? 'serve';
const dataDir = process.env.ARUS_DATA ?? './data';

if (command === 'serve') {
  const host = process.env.ARUS_HOST ?? '127.0.0.1';
  const port = Number(process.env.ARUS_PORT ?? 8791);
  const { server, auth } = await createArus({ dataDir });
  server.listen(port, host, () => {
    console.log('');
    console.log('  ArusCDN — self-hosted file CDN');
    console.log('  by @kizakixd · github.com/KiZakiXD · instagram @iamkizakixd · telegram @kizakixd');
    console.log(`  Panel : http://${host}:${port}/`);
    console.log(`  Files : http://${host}:${port}/f/<id>/<name>`);
    if (auth.openDevMode) {
      console.log('  WARNING: no ARUS_KEYS set — open dev mode, anyone can upload/delete.');
    }
    console.log('');
  });
} else if (command === 'prune') {
  const store = await new Store(dataDir).init();
  console.log(`pruned ${await store.pruneExpired()} expired file(s)`);
} else if (command === 'stats') {
  const store = await new Store(dataDir).init();
  console.log(JSON.stringify(store.stats(), null, 2));
} else {
  console.error(`unknown command: ${command} (serve | prune | stats)`);
  process.exit(2);
}
