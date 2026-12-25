// Ember Hub · runs on the audio thread: takes the microphone (input 0) and, in a call, the computer's sound (input 1), and hands over
// one second at a time as interleaved 16-bit samples at 16 kHz, plus loudness ten times a second. It never produces sound.
class Capture extends AudioWorkletProcessor {
  constructor({ processorOptions: { channels } }) {
    super();
    this.n = channels; this.block = new Int16Array(sampleRate * channels); this.at = 0; this.on = true;
    this.sum = new Float64Array(channels); this.peak = new Float64Array(channels); this.count = 0;
    this.port.onmessage = ({ data }) => { if (data.flush) this.flush(data.flush); if ('on' in data) this.on = data.on; };
  }
  flush(tag) { const part = this.block.slice(0, this.at); this.at = 0; this.port.postMessage({ pcm: part.buffer, flushed: tag }, [part.buffer]); }
  process(inputs) {
    if (!this.on) return true;
    const len = 128, mono = [];
    for (let c = 0; c < this.n; c++) {
      const chans = inputs[c] || []; let m = null;
      if (chans.length === 1) m = chans[0];
      else if (chans.length > 1) { m = new Float32Array(len); for (const x of chans) for (let i = 0; i < len; i++) m[i] += x[i] / chans.length; }
      mono.push(m);
    }
    for (let i = 0; i < len; i++) for (let c = 0; c < this.n; c++) {
      const x = mono[c] ? Math.max(-1, Math.min(1, mono[c][i])) : 0;
      this.block[this.at++] = Math.round(x * 32767); this.sum[c] += x * x; if (Math.abs(x) > this.peak[c]) this.peak[c] = Math.abs(x);
    }
    if (this.at === this.block.length) { const full = this.block; this.block = new Int16Array(full.length); this.at = 0; this.port.postMessage({ pcm: full.buffer }, [full.buffer]); }
    if ((this.count += len) >= sampleRate / 10) { this.port.postMessage({ rms: [...this.sum].map((s) => Math.sqrt(s / this.count)), peak: [...this.peak] }); this.count = 0; this.sum.fill(0); this.peak.fill(0); }
    return true;
  }
}
registerProcessor('eh-capture', Capture);
