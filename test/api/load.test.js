// The Saturday rush: a burst of app traffic when umpires open the app to grab
// open games. 200 requests should all succeed, quickly — no errors, and well
// under the "a minute / a page a second" bar.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const H = require('../helpers');
H.setupEnv();

let app;
before(async () => {
  app = await H.startApp();
  await app.ok('john', 'POST', '/api/auth/signup', { role: 'admin', email: 'john@qybsl.test', pin: '4321', name: 'John' });
});
after(() => app.close());

test('200 requests all succeed, quickly', async () => {
  const N = 200;
  const start = Date.now();
  // A realistic mix: the app's startup call and the static page it loads.
  const reqs = Array.from({ length: N }, (_, i) =>
    i % 2 === 0
      ? fetch(`${app.base}/api/me`)
      : fetch(`${app.base}/`));
  const results = await Promise.all(reqs);
  const elapsed = Date.now() - start;

  assert(results.every(r => r.status < 400), 'no request errored');
  assert(elapsed < 30000, `the burst finished in ${elapsed}ms (well under a minute)`);
});

test('a single page responds in well under a second', async () => {
  const t = Date.now();
  await fetch(`${app.base}/api/me`);
  assert(Date.now() - t < 1000, 'a page comes back in under a second');
});
