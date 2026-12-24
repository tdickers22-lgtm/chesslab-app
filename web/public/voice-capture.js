// Capture one utterance at a time. No microphone audio is sent to the speakers.
class VoiceCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.floor = 0.003;
    this.port.onmessage = ({ data }) => {
      this.armed = data === 'listen';
      this.reset();
    };
    this.reset();
  }

  reset() {
    this.preRoll = [];
    this.preSamples = 0;
    this.frames = [];
    this.samples = 0;
    this.onset = 0;
    this.quiet = 0;
    this.voiced = 0;
  }

  process(inputs) {
    const input = inputs[0]?.[0];
    if (!this.armed || !input?.length) return true;
    let energy = 0;
    for (const sample of input) energy += sample * sample;
    const level = Math.sqrt(energy / input.length);
    const aboveStart = level > Math.max(0.009, this.floor * 3);
    const aboveEnd = level > Math.max(0.005, this.floor * 1.65);
    const frame = new Float32Array(input);
    if (!this.frames.length) {
      this.preRoll.push(frame);
      this.preSamples += frame.length;
      while (this.preSamples > sampleRate * 0.24) this.preSamples -= this.preRoll.shift().length;
      this.onset = aboveStart ? this.onset + frame.length : Math.max(0, this.onset - frame.length / 2);
      if (!aboveStart) this.floor = Math.max(0.001, this.floor * 0.997 + level * 0.003);
      if (this.onset >= sampleRate * 0.075) {
        this.frames = this.preRoll;
        this.samples = this.preSamples;
        this.voiced = this.onset;
        this.port.postMessage({ kind: 'speech' });
      }
      return true;
    }

    this.frames.push(frame);
    this.samples += frame.length;
    this.quiet = aboveEnd ? 0 : this.quiet + frame.length;
    if (aboveEnd) this.voiced += frame.length;
    if (this.quiet < sampleRate * 0.66 && this.samples < sampleRate * 11.5) return true;
    if (this.voiced < sampleRate * 0.12) {
      this.reset();
      this.port.postMessage({ kind: 'listen' });
      return true;
    }

    const keep = this.samples - Math.max(0, this.quiet - Math.ceil(sampleRate * 0.18));
    const utterance = new Float32Array(keep);
    let offset = 0;
    for (const part of this.frames) {
      const used = Math.min(part.length, keep - offset);
      if (used === 0) break;
      utterance.set(part.subarray(0, used), offset);
      offset += used;
    }
    this.armed = false;
    this.reset();
    this.port.postMessage({ kind: 'utterance', utterance }, [utterance.buffer]);
    return true;
  }
}
registerProcessor('voice-capture', VoiceCapture);
