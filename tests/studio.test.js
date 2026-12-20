import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {SCENE_EFFECTS,parseSceneManifest} from '../server/submissions.js';

const source=readFileSync(new URL('../dist/studio.js',import.meta.url),'utf8');

test('web Scene Studio offers only effects Aether knows, by their saved names',()=>{
  const list=source.slice(source.indexOf('const EFFECTS=['),source.indexOf('].map(([kind'));
  const kinds=[...list.matchAll(/\['([A-Za-z ]+)','[^']+'/g)].map(m=>m[1]);
  assert.ok(kinds.length>=10);
  for(const k of kinds)assert.ok(SCENE_EFFECTS.includes(k),`${k} is a known effect`);
});

test('a package laid out like the web Studio builds it passes the scene check',()=>{
  const media=Buffer.from([0xFF,0xD8,0xFF,0xE0,...Array(60).fill(7)]), preview=Buffer.from([0xFF,0xD8,0xFF,0xDB,1,2,3]);
  const sha=b=>createHash('sha256').update(b).digest('hex');
  const manifest={format:1,title:'Night Ridge',author:'Lena',kind:'Static',
    layers:[{id:'A9CEF853-C845-4D90-97CC-CEBAFFB4AFC8',kind:'Snow',isEnabled:true,intensity:0.6,speed:1,reactsToAudio:false}],
    clock:{isEnabled:true,style:'Bold Aurora',placement:'Center',size:1,showsSeconds:false,showsDate:true,behindSubject:true,showsGreeting:false,greetingName:''},
    depth:false,files:[{role:'media',name:'media.jpg',byteCount:media.length,sha256:sha(media)},{role:'preview',name:'preview.jpg',byteCount:preview.length,sha256:sha(preview)}],
    createdWith:'Aether Art Scene Studio (web)'};
  const json=JSON.stringify(manifest), total=16+Buffer.byteLength(json)+media.length+preview.length;
  const parsed=parseSceneManifest(json,total,'Static');
  assert.equal(parsed.media.offset,16+Buffer.byteLength(json));
  assert.deepEqual(parsed.scene.layers.map(l=>l.kind),['Snow']);
  assert.equal(parsed.scene.clock.style,'Bold Aurora');
});
