const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const root = __dirname;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const cubic = (p0, p1, p2, p3, steps = 28) => Array.from({ length: steps + 1 }, (_, i) => {
  const t = i / steps, q = 1 - t;
  return { x:q*q*q*p0.x + 3*q*q*t*p1.x + 3*q*t*t*p2.x + t*t*t*p3.x,
    y:q*q*q*p0.y + 3*q*q*t*p1.y + 3*q*t*t*p2.y + t*t*t*p3.y };
});
const path1 = [{x:18,y:41},{x:72,y:41}, ...cubic({x:72,y:41},{x:105,y:41},{x:106,y:27},{x:88,y:28})];
const path2 = [{x:13,y:63},{x:89,y:63}, ...cubic({x:89,y:63},{x:114,y:63},{x:112,y:84},{x:91,y:84}), ...cubic({x:91,y:84},{x:78,y:84},{x:80,y:73},{x:88,y:73})];
const path3 = [{x:28,y:85},{x:65,y:85}, ...cubic({x:65,y:85},{x:82,y:85},{x:82,y:97},{x:99,y:97})];
const lines = [{ points:path1, width:6, color:[244,246,237,255] },
  { points:path2, width:6, color:[200,243,107,255] },
  { points:path3, width:6, color:[244,246,237,255] }];
function distanceToSegment(px, py, a, b) {
  const dx=b.x-a.x, dy=b.y-a.y, len=dx*dx+dy*dy;
  const t=len ? clamp(((px-a.x)*dx+(py-a.y)*dy)/len,0,1) : 0;
  return Math.hypot(px-(a.x+t*dx), py-(a.y+t*dy));
}
function rgbaAt(x, y) {
  const radius=22, cx=clamp(x,radius,128-radius), cy=clamp(y,radius,128-radius);
  if (Math.hypot(x-cx,y-cy)>radius) return [0,0,0,0];
  for (const line of lines) for (let i=1;i<line.points.length;i++)
    if (distanceToSegment(x,y,line.points[i-1],line.points[i])<=line.width/2) return line.color;
  for (const [cx,cy,r] of [[107,42,2.5],[108,53,2]]) if (Math.hypot(x-cx,y-cy)<r) return [200,243,107,255];
  return [30,48,40,255];
}
const crcTable = Uint32Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crc32(buf){let c=0xffffffff;for(const b of buf)c=crcTable[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function chunk(type,data){const name=Buffer.from(type),len=Buffer.alloc(4),crc=Buffer.alloc(4);len.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([name,data])));return Buffer.concat([len,name,data,crc]);}
function png(size,scale=4){
  const raw=Buffer.alloc((size*4+1)*size);
  for(let y=0;y<size;y++){
    const row=y*(size*4+1); raw[row]=0;
    for(let x=0;x<size;x++){
      const sums=[0,0,0,0];
      for(let sy=0;sy<scale;sy++)for(let sx=0;sx<scale;sx++){
        const color=rgbaAt((x+(sx+.5)/scale)*128/size,(y+(sy+.5)/scale)*128/size);
        for(let k=0;k<4;k++)sums[k]+=color[k];
      }
      for(let k=0;k<4;k++)raw[row+1+x*4+k]=Math.round(sums[k]/(scale*scale));
    }
  }
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(size,0);ihdr.writeUInt32BE(size,4);ihdr[8]=8;ihdr[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
const png128=png(128);fs.writeFileSync(path.join(root,'icon.png'),png128);
fs.writeFileSync(path.join(root,'apple-touch-icon.png'),png(180,2));
fs.writeFileSync(path.join(root,'app-icon-192.png'),png(192,2));
fs.writeFileSync(path.join(root,'app-icon-512.png'),png(512,1));
const sizes=[16,32,48,128], images=sizes.map(png), header=Buffer.alloc(6);header.writeUInt16LE(0,0);header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4);
let offset=6+16*sizes.length;
const entries=images.map((image,i)=>{const entry=Buffer.alloc(16),n=sizes[i];entry[0]=n===256?0:n;entry[1]=n===256?0:n;entry[2]=0;entry[3]=0;entry.writeUInt16LE(1,4);entry.writeUInt16LE(32,6);entry.writeUInt32LE(image.length,8);entry.writeUInt32LE(offset,12);offset+=image.length;return entry;});
fs.writeFileSync(path.join(root,'favicon.ico'),Buffer.concat([header,...entries,...images]));
