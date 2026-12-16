// Fila circular entre o emulador e a placa de som.
class Player extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(16384);
    this.r = 0; this.fill = 0; this.tick = 0; this.last = 0;
    this.port.onmessage = ({ data }) => {
      if (data === 'clear') { this.fill = 0; return; }
      for (const v of data) {
        if (this.fill === this.buf.length) break;
        this.buf[(this.r + this.fill++) & 16383] = v;
      }
    };
  }
  process(_, [[out]]) {
    for (let i = 0; i < out.length; i++) {
      if (this.fill) { this.last = this.buf[this.r]; this.r = (this.r + 1) & 16383; this.fill--; }
      else this.last *= 0.99; // sem dados: desce a zero sem estalo
      out[i] = this.last;
    }
    if (++this.tick % 8 === 0) this.port.postMessage(this.fill);
    return true;
  }
}
registerProcessor('player', Player);
