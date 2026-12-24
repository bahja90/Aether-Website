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
test('submit page sends the subject position and loads the shared picker',()=>{
  const js=readFileSync(new URL('../dist/submit.js',import.meta.url),'utf8'), html=readFileSync(new URL('../dist/submit.html',import.meta.url),'utf8');
  assert.match(js,/import \{focusPicker\} from '\.\/focus-picker\.js\?v=\d+'/);
  assert.match(js,/focusPoint:picker\?\.get\(\)\|\|undefined/);
  assert.match(html,/id="focus-picker"/);assert.match(html,/focus-picker\.css\?v=\d+/);
});
test('submit page asks for the current Artist Agreement, which the server requires',async()=>{
  const {AGREEMENT_VERSION}=await import('../server/submissions.js');
  const js=readFileSync(new URL('../dist/submit.js',import.meta.url),'utf8'), html=readFileSync(new URL('../dist/submit.html',import.meta.url),'utf8');
  const page=readFileSync(new URL('../dist/artist-agreement.html',import.meta.url),'utf8');
  assert.match(html,new RegExp(`<input name="rights" type="checkbox" required data-agreement="${AGREEMENT_VERSION}">`));
  assert.match(html,/href="artist-agreement\.html"/);
  assert.match(js,/agreement:f\.rights\.dataset\.agreement/);
  assert.ok(page.includes(`Version ${AGREEMENT_VERSION}`),'agreement page shows the version the server checks');
  assert.match(page,/add Aether’s watermark to the copy that people who use Aether for free receive/);
  assert.match(readFileSync(new URL('../dist/artist.html',import.meta.url),'utf8'),new RegExp(`data-agreement="${AGREEMENT_VERSION}"`),'the artist page asks for the same version');
  assert.doesNotMatch(page+html,/\bAuthor\b/,'creators are called Artist');
});
test('submit page offers exactly the app’s sidebar categories, in the app’s order',async()=>{
  const {CATEGORY_GROUPS}=await import('../server/submissions.js');
  const html=readFileSync(new URL('../dist/submit.html',import.meta.url),'utf8');
  const select=html.match(/<select name="category" required>(.*?)<\/select>/s)[1];
  const options=[...select.matchAll(/<option value="([^"]*)">([^<]*)<\/option>/g)].slice(1).map(m=>({value:m[1],title:m[2].replace(/&amp;/g,'&')}));
  assert.deepEqual(options,CATEGORY_GROUPS);
  // Aether's WallpaperCategory.browsingCategories / browsingTitle (app 0.65), without Unspecified.
  assert.deepEqual(CATEGORY_GROUPS.map(g=>g.title),['Art & Design','Animals','Anime & Animation','Characters','Fantasy','Gaming','Humor','Movies & TV','Music','Nature','Sci-Fi & Technology','Sports','Vehicles']);
});
