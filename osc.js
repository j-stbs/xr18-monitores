'use strict';
// Codificación / decodificación OSC mínima (lo que usa la XR18).

function oscString(s) {
  const b = Buffer.from(s + '\0', 'utf8');
  return Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
}

// args: [{ type: 'f'|'i'|'s'|'b', value }]
function oscMessage(address, args = []) {
  let tags = ',';
  const data = [];
  for (const a of args) {
    tags += a.type;
    if (a.type === 'f') { const b = Buffer.alloc(4); b.writeFloatBE(a.value); data.push(b); }
    else if (a.type === 'i') { const b = Buffer.alloc(4); b.writeInt32BE(a.value); data.push(b); }
    else if (a.type === 's') data.push(oscString(a.value));
    else if (a.type === 'b') {
      const n = Buffer.alloc(4); n.writeInt32BE(a.value.length);
      data.push(n, a.value, Buffer.alloc((4 - (a.value.length % 4)) % 4));
    }
  }
  return Buffer.concat([oscString(address), oscString(tags), ...data]);
}

function readString(buf, off) {
  let end = buf.indexOf(0, off);
  if (end < 0) end = buf.length;
  return [buf.toString('utf8', off, end), (end + 4) & ~3];
}

// Devuelve { address, args: [{ type, value }] } o null.
function parseOsc(buf) {
  try {
    let [address, off] = readString(buf, 0);
    if (!address.startsWith('/')) return null;
    if (off >= buf.length) return { address, args: [] };
    let tags;
    [tags, off] = readString(buf, off);
    const args = [];
    for (const t of tags.slice(1)) {
      if (t === 'f') { args.push({ type: 'f', value: buf.readFloatBE(off) }); off += 4; }
      else if (t === 'i') { args.push({ type: 'i', value: buf.readInt32BE(off) }); off += 4; }
      else if (t === 's') { let s; [s, off] = readString(buf, off); args.push({ type: 's', value: s }); }
      else if (t === 'b') {
        const n = buf.readInt32BE(off);
        args.push({ type: 'b', value: buf.subarray(off + 4, off + 4 + n) });
        off += 4 + n + ((4 - (n % 4)) % 4);
      } else break;
    }
    return { address, args };
  } catch {
    return null;
  }
}

// Bloque de medidores de la XR: int32 LE (cantidad) + int16 LE por valor, en 1/256 dB.
function parseMeterBlob(blob) {
  if (!blob || blob.length < 6) return [];
  let n = blob.readInt32LE(0);
  const max = Math.floor((blob.length - 4) / 2);
  if (!(n > 0 && n <= max)) n = max;
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = blob.readInt16LE(4 + i * 2) / 256;
  return out;
}

module.exports = { oscString, oscMessage, readString, parseOsc, parseMeterBlob };
