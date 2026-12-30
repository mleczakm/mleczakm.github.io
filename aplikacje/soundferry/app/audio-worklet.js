// Runs on the browser's audio thread. `Player` mirrors core/src/jitter.rs in the
// SoundFerry repository: it orders packets, hides gaps and follows the
// computer's clock. `Mic` turns the microphone into packets.
const TAPS = 64, HALF = 32, PHASES = 512, RATE = 48000;

function besselI0(x) {
  let sum = 1, term = 1;
  for (let k = 1; term > 1e-12 * sum; k++) { term *= (x / (2 * k)) ** 2; sum += term; }
  return sum;
}

/** Windowed-sinc resampler whose ratio may change on every sample. */
class Resampler {
  constructor(ratio) {
    const cutoff = 0.925 / Math.max(1, ratio);
    this.table = new Float32Array((PHASES + 1) * TAPS);
    for (let p = 0; p <= PHASES; p++) {
      const row = new Float64Array(TAPS);
      let sum = 0;
      for (let i = 0; i < TAPS; i++) {
        const x = i - (HALF - 1) - p / PHASES, a = Math.PI * x * cutoff, w = 1 - (x / HALF) ** 2;
        row[i] = w > 0 ? (Math.abs(a) < 1e-9 ? 1 : Math.sin(a) / a) * besselI0(9 * Math.sqrt(w)) : 0;
        sum += row[i];
      }
      for (let i = 0; i < TAPS; i++) this.table[p * TAPS + i] = row[i] / sum;
    }
    this.l = new Float32Array(32768);
    this.r = new Float32Array(32768);
    this.out = new Float32Array(2);
    this.reset();
  }
  reset() {
    this.l.fill(0, 0, HALF); this.r.fill(0, 0, HALF);
    this.len = HALF - 1;
    this.pos = HALF - 1;
  }
  get buffered() { return Math.max(0, this.len - this.pos); }
  push(l, r) { this.l[this.len] = l; this.r[this.len++] = r; }
  /** Writes one frame to `out`, or returns false if more input is needed. */
  next(step) {
    const i = Math.floor(this.pos);
    if (i + HALF >= this.len) return false;
    const ph = (this.pos - i) * PHASES, p = Math.floor(ph), f = ph - p;
    const { table, l, r } = this;
    let a = p * TAPS, b = a + TAPS, s = i + 1 - HALF, x = 0, y = 0;
    for (let k = 0; k < TAPS; k++, a++, b++, s++) {
      const c = table[a] + (table[b] - table[a]) * f;
      x += l[s] * c;
      y += r[s] * c;
    }
    this.out[0] = x; this.out[1] = y;
    this.pos += step;
    return true;
  }
  compact() {
    const drop = Math.max(0, Math.min(Math.floor(this.pos) + 1 - HALF, this.len));
    if (drop < 1024) return;
    this.l.copyWithin(0, drop, this.len); this.r.copyWithin(0, drop, this.len);
    this.len -= drop;
    this.pos -= drop;
  }
}

const SLOTS = 4096;
const FLOOR = { low: 0.03, balanced: 0.08, stable: 0.35 };

class Player extends AudioWorkletProcessor {
  constructor(o) {
    super();
    this.frame = o.processorOptions.frame;
    this.mode = o.processorOptions.mode;
    this.slots = new Array(SLOTS).fill(null);
    this.next = this.high = -1;
    this.last = new Float32Array(this.frame * 2);
    this.hide = 1; // fades concealed audio
    this.nominal = RATE / sampleRate;
    this.rs = new Resampler(this.nominal);
    this.playing = false;
    this.fade = this.level = this.trim = this.extra = 0;
    this.lost = this.gaps = this.peak = this.blocks = 0;
    this.port.onmessage = ({ data }) => {
      if (data.mode) { this.mode = data.mode; this.extra = 0; } else this.insert(data);
    };
  }
  insert(buf) {
    if (buf.byteLength !== 4 + this.frame * 6) return;
    const seq = new DataView(buf).getUint32(0);
    if (this.next >= 0 && (seq < this.next || seq >= this.next + SLOTS)) {
      if (seq < this.next) return;
      this.next = this.high = -1;
      this.slots.fill(null);
      this.playing = false;
    }
    if (this.next < 0) { this.next = seq; this.high = seq - 1; }
    this.slots[seq % SLOTS] = buf;
    this.high = Math.max(this.high, seq);
  }
  get available() { return (this.next < 0 ? 0 : (this.high + 1 - this.next) * this.frame) + this.rs.buffered; }
  /** Moves one packet, or something to cover its absence, to the resampler. */
  decode(empty) {
    const n = this.frame, last = this.last;
    let buf = null;
    if (!empty) {
      if (this.next < 0 || this.next > this.high) return false;
      buf = this.slots[this.next % SLOTS];
      this.slots[this.next % SLOTS] = null;
      this.next++;
      if (!buf) this.lost++;
    }
    if (buf) {
      const b = new Uint8Array(buf, 4), from = this.hide;
      for (let i = 0, j = 0; i < n * 2; i++, j += 3) last[i] = ((b[j] << 8 | b[j + 1] << 16 | b[j + 2] << 24) >> 8) / 8388608;
      for (let i = 0; i < n; i++) {
        const g = from < 1 ? from + (1 - from) * i / n : 1;
        this.rs.push(last[2 * i] * g, last[2 * i + 1] * g);
      }
      this.hide = 1;
    } else {
      // The previous packet backwards, fading: it joins up without a click.
      const to = Math.max(0, this.hide - 0.5);
      for (let i = 0; i < n >> 1; i++) for (let c = 0; c < 2; c++) {
        const a = 2 * i + c, z = 2 * (n - 1 - i) + c, t = last[a];
        last[a] = last[z]; last[z] = t;
      }
      for (let i = 0; i < n; i++) {
        const g = this.hide + (to - this.hide) * i / n;
        this.rs.push(last[2 * i] * g, last[2 * i + 1] * g);
      }
      this.hide = to;
    }
    return true;
  }
  skipTo(target) {
    const extra = Math.floor((this.available - target) / this.frame);
    for (let i = 0; i < extra; i++) this.slots[this.next++ % SLOTS] = null;
  }
  process(_, [out]) {
    const L = out[0], R = out[1] || out[0], n = L.length, dt = n / sampleRate;
    const target = (FLOOR[this.mode] + this.extra) * RATE + this.frame;
    if (!this.playing && this.available >= target) {
      this.playing = true;
      this.fade = this.trim = 0;
      this.skipTo(target);
      this.level = this.available;
    }
    if (this.playing) {
      const avail = this.available;
      this.level += (avail - this.level) * Math.min(1, dt / 0.4);
      const err = (this.level - target) / RATE;
      if (err > 0.15 && avail > target * 1.5) { this.skipTo(target); this.level = this.available; this.fade = 0; }
      this.trim += (Math.max(-0.004, Math.min(0.004, err * 0.12)) - this.trim) * Math.min(1, dt / 0.8);
      const step = this.nominal * (1 + this.trim);
      for (let i = 0; i < n; i++) {
        let ok = this.rs.next(step);
        while (!ok) {
          this.rs.compact();
          if (!this.playing) break;
          if (!this.decode(false)) {
            // Ran dry: fade out, then wait until the buffer fills again.
            this.playing = false;
            this.gaps++;
            this.extra = Math.min(0.4, this.extra + 0.03);
            this.decode(true); this.decode(true);
          }
          ok = this.rs.next(step);
        }
        if (!ok) break;
        this.fade = Math.min(1, this.fade + 1 / 240);
        L[i] = this.rs.out[0] * this.fade;
        R[i] = this.rs.out[1] * this.fade;
        this.peak = Math.max(this.peak, Math.abs(L[i]), Math.abs(R[i]));
      }
      this.rs.compact();
      this.extra *= 1 - dt / 120;
    }
    if (++this.blocks % 16 === 0) {
      this.port.postMessage({ peak: this.peak, ms: this.level / RATE * 1000, lost: this.lost, gaps: this.gaps, playing: this.playing });
      this.peak = 0;
    }
    return true;
  }
}

class Mic extends AudioWorkletProcessor {
  constructor(o) {
    super();
    this.frame = o.processorOptions.frame;
    this.step = sampleRate / RATE;
    this.rs = new Resampler(this.step);
    this.seq = this.at = this.peak = 0;
    this.fresh();
  }
  fresh() {
    this.buf = new ArrayBuffer(4 + this.frame * 6);
    new DataView(this.buf).setUint32(0, this.seq++);
    this.b = new Uint8Array(this.buf, 4);
    this.at = 0;
  }
  process([input]) {
    if (!input.length) return true;
    const l = input[0], r = input[1] || l;
    for (let i = 0; i < l.length; i++) this.rs.push(l[i], r[i]);
    while (this.rs.next(this.step)) {
      for (let c = 0; c < 2; c++) {
        const x = this.rs.out[c], v = Math.max(-8388608, Math.min(8388607, Math.round(x * 8388608)));
        this.peak = Math.max(this.peak, Math.abs(x));
        this.b[this.at++] = v; this.b[this.at++] = v >> 8; this.b[this.at++] = v >> 16;
      }
      if (this.at === this.b.length) {
        this.port.postMessage({ packet: this.buf, peak: this.peak }, [this.buf]);
        this.peak = 0;
        this.fresh();
      }
    }
    this.rs.compact();
    return true;
  }
}

registerProcessor('sf-player', Player);
registerProcessor('sf-mic', Mic);
