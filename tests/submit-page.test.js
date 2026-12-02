import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
// The browser form must send the one-time upload token on every upload step, including completion.
test('submit page sends the upload token for file, thumbnail and completion',()=>{
  const js=readFileSync(new URL('../dist/submit.js',import.meta.url),'utf8');
  assert.match(js,/put\(`\/api\/submissions\/\$\{id\}\/file\?part=\$\{n\}`,token/);
  assert.match(js,/put\(`\/api\/submissions\/\$\{id\}\/thumbnail`,token/);
  assert.match(js,/call\(`\/api\/submissions\/\$\{id\}\/complete`,\{\},token\)/);
  assert.match(js,/headers\['X-Upload-Token'\]=token/);
});
test('scripts and styles are revalidated on every visit',()=>{
  const h=readFileSync(new URL('../dist/_headers',import.meta.url),'utf8');
  assert.match(h,/\/\*\.js\n  Cache-Control: public, max-age=0, must-revalidate/);
  assert.match(h,/\/\*\.css\n  Cache-Control: public, max-age=0, must-revalidate/);
});
