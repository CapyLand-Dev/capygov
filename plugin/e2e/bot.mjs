// Мінімальний клієнт Minecraft 26.2 (offline-mode, без стиснення): вхід, команди, діалоги.
import net from 'node:net';
import { createHash } from 'node:crypto';

const varint = (n) => { const b = []; n >>>= 0; do { let x = n & 127; n >>>= 7; b.push(n ? x | 128 : x); } while (n); return Buffer.from(b); };
const str = (s) => { const b = Buffer.from(s); return Buffer.concat([varint(b.length), b]); };
export function offlineUuid(name) {
  const h = createHash('md5').update('OfflinePlayer:' + name).digest(); h[6] = (h[6] & 15) | 48; h[8] = (h[8] & 63) | 128;
  return h.toString('hex').replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5');
}

class Reader {
  constructor(b) { this.b = b; this.o = 0; }
  varint() { let r = 0, s = 0, x; do { x = this.b[this.o++]; r |= (x & 127) << s; s += 7; } while (x & 128); return r; }
  take(n) { const r = this.b.subarray(this.o, this.o + n); this.o += n; return r; }
  nstr() { const n = this.b.readUInt16BE(this.o); this.o += 2; return this.take(n).toString(); }
  i32() { const v = this.b.readInt32BE(this.o); this.o += 4; return v; }
  tag() { const t = this.b[this.o++]; return { t, v: this.val(t) }; }
  val(t) {
    switch (t) {
      case 0: return null;
      case 1: return this.take(1).readInt8(); case 2: return this.take(2).readInt16BE(); case 3: return this.i32();
      case 4: return this.take(8).readBigInt64BE(); case 5: return this.take(4).readFloatBE(); case 6: return this.take(8).readDoubleBE();
      case 7: return this.take(this.i32()); case 8: return this.nstr();
      case 9: { const et = this.b[this.o++], n = this.i32(); return { et, items: Array.from({ length: n }, () => ({ t: et, v: this.val(et) })) }; }
      case 10: { const m = {}; for (;;) { const k = this.b[this.o++]; if (!k) return m; const name = this.nstr(); m[name] = { t: k, v: this.val(k) }; } }
      case 11: return Array.from({ length: this.i32() }, () => this.i32());
      case 12: return Array.from({ length: this.i32() }, () => this.take(8).readBigInt64BE());
    }
    throw new Error('nbt ' + t);
  }
}
const nstr = (s) => { const b = Buffer.from(s), l = Buffer.alloc(2); l.writeUInt16BE(b.length); return Buffer.concat([l, b]); };
const i32 = (n) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
function enc({ t, v }) {
  switch (t) {
    case 1: return Buffer.from([v & 255]); case 3: return i32(v); case 8: return nstr(v);
    case 9: return Buffer.concat([Buffer.from([v.et]), i32(v.items.length), ...v.items.map(enc)]);
    case 10: return Buffer.concat([...Object.entries(v).flatMap(([k, x]) => [Buffer.from([x.t]), nstr(k), enc(x)]), Buffer.from([0])]);
    case 11: return Buffer.concat([i32(v.length), ...v.map(i32)]);
    case 12: return Buffer.concat([i32(v.length), ...v.map((x) => { const b = Buffer.alloc(8); b.writeBigInt64BE(x); return b; })]);
  }
  throw new Error('enc ' + t);
}
// NBT → звичайний JS (для читання тексту)
const plain = ({ t, v }) => t === 9 ? v.items.map(plain) : t === 10 ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])) : v;
export const textOf = (c) => typeof c === 'string' ? c : Array.isArray(c) ? c.map(textOf).join('') : c ? (c.text ?? c[''] ?? c.translate ?? '') + (c.extra ?? []).map(textOf).join('') : '';

export class Bot {
  static async join(name, host, protocol) { const b = new Bot(); await b.#connect(name, host, protocol); return b; }
  inbox = []; waiters = []; state = 'login';
  send(id, ...parts) { const body = Buffer.concat([varint(id), ...parts]); this.sock.write(Buffer.concat([varint(body.length), body])); }
  #connect(name, host, protocol) {
    this.name = name;
    return new Promise((ok, fail) => {
      this.sock = net.connect(25565, host, () => {
        this.send(0, varint(protocol), str(host), Buffer.from([0x63, 0xdd]), varint(2));
        this.send(0, str(name), Buffer.from(offlineUuid(name).replaceAll('-', ''), 'hex'));
      });
      let buf = Buffer.alloc(0);
      this.sock.on('error', fail);
      this.sock.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        for (;;) {
          const r = new Reader(buf);
          let n; try { if (!buf.length || (buf.length < 5 && buf[buf.length - 1] & 128)) return; n = r.varint(); } catch { return; }
          if (buf.length < r.o + n) return;
          const p = new Reader(buf.subarray(r.o, r.o + n)); buf = buf.subarray(r.o + n);
          this.#packet(p.varint(), p, ok, fail);
        }
      });
    });
  }
  #packet(id, p, ok, fail) {
    const rest = () => p.b.subarray(p.o);
    if (this.state === 'login') {
      if (id === 0) return fail(new Error('login disconnect: ' + rest().toString()));
      if (id === 2) { this.send(3); this.state = 'config'; this.send(0, str('uk_ua'), Buffer.from([4]), varint(0), Buffer.from([1, 127]), varint(1), Buffer.from([0, 1]), varint(0)); }
    } else if (this.state === 'config') {
      if (id === 14) this.send(7, rest()); else if (id === 4) this.send(4, rest()); else if (id === 5) this.send(5, rest());
      else if (id === 2) fail(new Error('config disconnect: ' + rest().toString()));
      else if (id === 3) { this.send(3); this.state = 'play'; }
    } else {
      if (id === 44) this.send(28, rest()); else if (id === 61) this.send(45, rest());
      else if (id === 72) { this.send(0, varint(p.varint())); if (!this.ready) { this.ready = true; this.send(44); ok(); } }
      else if (id === 12 - 1) this.send(11, Buffer.from([0x41, 0xc8, 0, 0]));
      else if (id === 32) this.#push({ kind: 'kick', text: textOf(plain(p.tag())) });
      else if (id === 121) this.#push({ kind: 'chat', text: textOf(plain(p.tag())) });
      else if (id === 139) this.#push({ kind: 'clear', text: '' });
      else if (id === 140) { if (p.varint() !== 0) throw new Error('dialog не inline'); const raw = p.tag(); this.#push(dialog(raw)); }
    }
  }
  #push(m) { const w = this.waiters.shift(); if (w) w(m); else this.inbox.push(m); }
  next(ms = 5000) {
    if (this.inbox.length) return Promise.resolve(this.inbox.shift());
    return new Promise((ok) => { const w = (m) => { clearTimeout(t); ok(m); }; const t = setTimeout(() => { this.waiters = this.waiters.filter((x) => x !== w); ok({ kind: 'timeout', text: '' }); }, ms); this.waiters.push(w); });
  }
  async want(kind, part = '') {
    for (let i = 0; i < 20; i++) { const m = await this.next(); if (m.kind === kind && m.text.includes(part)) {
      // Paper реєструє кнопки діалогу раз на тік: натискання, швидше за 50 мс, губиться. Людина так не встигає.
      if (kind === 'dialog') await new Promise((r) => setTimeout(r, 100));
      return m;
    } if (m.kind === 'timeout' || m.kind === 'kick' || (m.kind === 'dialog')) throw new Error(`${this.name}: чекали ${kind} «${part}», отримали ${m.kind} «${m.text}»`); }
    throw new Error('забагато повідомлень');
  }
  command(c) { this.inbox = []; this.send(7, str(c)); }
  click(button, inputs = {}) {
    const a = button.action.v; const additions = { ...(a.additions?.v ?? a.payload?.v ?? {}) };
    for (const [k, v] of Object.entries(inputs)) additions[k] = { t: 8, v };
    const tag = Buffer.concat([Buffer.from([10]), enc({ t: 10, v: additions })]);
    this.send(68, str(a.id.v), varint(tag.length), tag);
  }
  quit() { this.sock.destroy(); }
}

function dialog(raw) {
  const d = plain(raw), v = raw.v;
  const list = [...(v.actions?.v.items ?? []), v.yes, v.no, v.exit_action].filter(Boolean);
  const buttons = Object.fromEntries(list.map((b) => [textOf(plain(b).label), { action: b.v.action, plain: plain(b) }]));
  const body = Array.isArray(d.body) ? d.body : [d.body];
  return { kind: 'dialog', text: textOf(d.title) + '\n' + body.map((x) => textOf(x.contents)).join('\n'), buttons, raw: d };
}
