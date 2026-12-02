// Incremental SHA-256 for large files: Web Crypto can only hash a whole buffer at once,
// which fails for multi-hundred-megabyte uploads. Feed chunks with update(), then hex().
const K=new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
export class Sha256{
  constructor(){this.h=new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);this.buffer=new Uint8Array(64);this.used=0;this.length=0;this.w=new Uint32Array(64);}
  block(d,o){
    const w=this.w,h=this.h;
    for(let i=0;i<16;i++)w[i]=(d[o+i*4]<<24)|(d[o+i*4+1]<<16)|(d[o+i*4+2]<<8)|d[o+i*4+3];
    for(let i=16;i<64;i++){const a=w[i-15],b=w[i-2];
      w[i]=(((a>>>7)|(a<<25))^((a>>>18)|(a<<14))^(a>>>3))+w[i-7]+(((b>>>17)|(b<<15))^((b>>>19)|(b<<13))^(b>>>10))+w[i-16]|0;}
    let A=h[0],B=h[1],C=h[2],D=h[3],E=h[4],F=h[5],G=h[6],H=h[7];
    for(let i=0;i<64;i++){
      const t1=H+(((E>>>6)|(E<<26))^((E>>>11)|(E<<21))^((E>>>25)|(E<<7)))+((E&F)^(~E&G))+K[i]+w[i]|0;
      const t2=(((A>>>2)|(A<<30))^((A>>>13)|(A<<19))^((A>>>22)|(A<<10)))+((A&B)^(A&C)^(B&C))|0;
      H=G;G=F;F=E;E=D+t1|0;D=C;C=B;B=A;A=t1+t2|0;}
    h[0]=h[0]+A|0;h[1]=h[1]+B|0;h[2]=h[2]+C|0;h[3]=h[3]+D|0;h[4]=h[4]+E|0;h[5]=h[5]+F|0;h[6]=h[6]+G|0;h[7]=h[7]+H|0;
  }
  update(data){
    let i=0;this.length+=data.length;
    if(this.used){const take=Math.min(64-this.used,data.length);this.buffer.set(data.subarray(0,take),this.used);this.used+=take;i=take;
      if(this.used<64)return this;this.block(this.buffer,0);this.used=0;}
    for(;i+64<=data.length;i+=64)this.block(data,i);
    if(i<data.length){this.buffer.set(data.subarray(i),0);this.used=data.length-i;}
    return this;
  }
  hex(){
    const bits=this.length*8, tail=new Uint8Array((this.used<56?64:128)-this.used);tail[0]=0x80;
    const view=new DataView(tail.buffer);view.setUint32(tail.length-8,Math.floor(bits/2**32));view.setUint32(tail.length-4,bits>>>0);
    this.length-=tail.length;this.update(tail);
    return Array.from(this.h,v=>(v>>>0).toString(16).padStart(8,'0')).join('');
  }
}
export async function hashFile(file,onProgress){
  const sha=new Sha256(), step=8*1024*1024;
  for(let offset=0;offset<file.size;offset+=step){
    sha.update(new Uint8Array(await file.slice(offset,offset+step).arrayBuffer()));
    onProgress?.(Math.min(1,(offset+step)/file.size));
  }
  return sha.hex();
}
