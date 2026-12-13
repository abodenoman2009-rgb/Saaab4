/**
 * AudioWorkletProcessor that captures mono microphone input on the audio rendering
 * thread, performs phase-continuous linear resampling from the hardware sampleRate
 * to 16 kHz, packs fixed 30 ms PCM16 frames (480 samples), and posts them using
 * recycled transferable ArrayBuffers to minimize garbage collection pauses.
 */
class MicCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.targetRate = opts.targetSampleRate || 16000;
    this.frameSamples = opts.frameSamples || 480; // 30 ms at 16 kHz
    this.ratio = sampleRate / this.targetRate;
    this.phase = 0;
    this.prevSample = 0;
    this.hasPrev = false;
    this.gated = false;

    this.pool = [];
    for (let i = 0; i < 6; i++) {
      this.pool.push(new Int16Array(this.frameSamples));
    }
    this.currentFrame = this.pool.pop();
    this.writeIndex = 0;
    this.energySum = 0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'recycle' && msg.buffer instanceof ArrayBuffer) {
        if (this.pool.length < 12 && msg.buffer.byteLength === this.frameSamples * 2) {
          this.pool.push(new Int16Array(msg.buffer));
        }
      } else if (msg.type === 'gate') {
        this.gated = Boolean(msg.gated);
        if (this.gated) {
          // Drop any partially captured echo frame immediately when assistant starts speaking
          this.writeIndex = 0;
          this.energySum = 0;
        }
      }
    };
  }

  acquireFrame() {
    return this.pool.length > 0 ? this.pool.pop() : new Int16Array(this.frameSamples);
  }

  pushSample(sample) {
    const clamped = sample > 1 ? 1 : sample < -1 ? -1 : sample;
    this.energySum += clamped * clamped;
    this.currentFrame[this.writeIndex++] =
      clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);

    if (this.writeIndex >= this.frameSamples) {
      const finished = this.currentFrame;
      const rms = Math.min(1, Math.sqrt(this.energySum / this.frameSamples) * 3.2);
      this.currentFrame = this.acquireFrame();
      this.writeIndex = 0;
      this.energySum = 0;

      if (!this.gated) {
        const buffer = finished.buffer;
        this.port.postMessage({ type: 'frame', buffer, rms }, [buffer]);
      } else {
        this.pool.push(finished);
      }
    }
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const channel = input[0];
    const len = channel.length;
    if (len === 0) return true;

    if (this.gated) {
      this.prevSample = channel[len - 1];
      this.hasPrev = true;
      this.phase = 0;
      return true;
    }

    if (sampleRate === this.targetRate) {
      for (let i = 0; i < len; i++) {
        this.pushSample(channel[i]);
      }
      return true;
    }

    const ratio = this.ratio;
    let pos = this.phase;
    while (pos < len) {
      let s0;
      let s1;
      let frac;
      if (pos < 0) {
        s0 = this.hasPrev ? this.prevSample : channel[0];
        s1 = channel[0];
        frac = pos + 1;
      } else {
        const idx = pos | 0;
        frac = pos - idx;
        s0 = channel[idx];
        s1 = idx + 1 < len ? channel[idx + 1] : channel[len - 1];
      }
      this.pushSample(s0 + (s1 - s0) * frac);
      pos += ratio;
    }

    this.prevSample = channel[len - 1];
    this.hasPrev = true;
    this.phase = pos - len;
    return true;
  }
}

registerProcessor('mic-capture-processor', MicCaptureProcessor);
