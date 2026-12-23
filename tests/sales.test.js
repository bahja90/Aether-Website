import test from 'node:test';import assert from 'node:assert/strict';import {gzipSync} from 'node:zlib';import {sales} from '../server/sales.js';
test('sales remain unavailable without Apple credentials',async()=>{assert.equal((await sales({})).status,'not_connected');});
test('official report parsing filters SKU, nets refunds, and keeps currencies separate',async()=>{
 const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);const pem=Buffer.from(await crypto.subtle.exportKey('pkcs8',pair.privateKey)).toString('base64');const old=globalThis.fetch;
 globalThis.fetch=async(url,options)=>{assert.equal(new URL(url).searchParams.get('filter[reportType]'),'SALES');const token=options.headers.Authorization.split(' ')[1].split('.');assert.equal(JSON.parse(Buffer.from(token[0],'base64url')).alg,'ES256');assert.equal(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},pair.publicKey,Buffer.from(token[2],'base64url'),new TextEncoder().encode(token[0]+'.'+token[1])),true);
 return new Response(gzipSync('SKU\tUnits\tDeveloper Proceeds\tCurrency of Proceeds\ncom.bahja90.aether.removeWatermark\t2\t3.50\tUSD\ncom.bahja90.aether.removeWatermark\t-1\t3.50\tUSD\ncom.bahja90.aether.removeWatermark\t1\t3.00\tEUR\nother\t99\t2\tUSD\n'));};
 try{const r=await sales({ASC_ISSUER_ID:'issuer',ASC_KEY_ID:'kid',ASC_VENDOR_NUMBER:'vendor',ASC_PRIVATE_KEY:pem});assert.equal(r.units,2);assert.deepEqual(r.proceeds,{USD:3.5,EUR:3});
  // A new app has another purchase: the report follows APP_PRODUCT_ID, like the purchase check.
  const other=await sales({ASC_ISSUER_ID:'issuer',ASC_KEY_ID:'kid',ASC_VENDOR_NUMBER:'vendor',ASC_PRIVATE_KEY:pem,APP_PRODUCT_ID:'other'});assert.equal(other.units,99);}finally{globalThis.fetch=old;}
});
