import { api } from '../../lib/api';

export function canUseVoiceAudio() {
  return !!navigator.mediaDevices?.getUserMedia && typeof AudioContext !== 'undefined' &&
    typeof AudioWorkletNode !== 'undefined';
}

function wav(samples: Float32Array, sourceRate: number) {
  const rate = 16000;
  const step = sourceRate / rate;
  const length = Math.floor(samples.length / step);
  const view = new DataView(new ArrayBuffer(44 + length * 2));
  const tag = (offset: number, name: string) => {
    for (let i = 0; i < name.length; i++) view.setUint8(offset + i, name.charCodeAt(i));
  };
  tag(0, 'RIFF');
  view.setUint32(4, 36 + length * 2, true);
  tag(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, length * 2, true);
  for (let i = 0; i < length; i++) {
    const start = Math.floor(i * step);
    const end = Math.max(start + 1, Math.floor((i + 1) * step));
    let sum = 0;
    for (let j = start; j < end; j++) sum += samples[j];
    const sample = Math.max(-1, Math.min(1, sum / (end - start)));
    view.setInt16(44 + i * 2, sample * 32767, true);
  }
  return view.buffer;
}

export type CaptureEvent = 'speech' | 'listen';
export class VoiceAudio {
  private readonly abort = new AbortController();

  private constructor(private context: AudioContext, private stream: MediaStream, private capture: AudioWorkletNode) {}

  static async open(onClip: (clip: ArrayBuffer) => void, onActivity: (activity: CaptureEvent) => void, onDisconnect: () => void) {
    const context = new AudioContext();
    const resume = context.resume();
    const mic = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    try {
      const [, stream] = await Promise.all([resume, mic, context.audioWorklet.addModule('/voice-capture.js')]);
      const source = context.createMediaStreamSource(stream);
      const capture = new AudioWorkletNode(context, 'voice-capture');
      const session = new VoiceAudio(context, stream, capture);
      capture.port.onmessage = ({ data }) => {
        if (data.kind === 'utterance') onClip(wav(data.utterance, context.sampleRate));
        else if (data.kind === 'speech' || data.kind === 'listen') onActivity(data.kind);
      };
      capture.onprocessorerror = onDisconnect;
      for (const track of stream.getAudioTracks()) track.addEventListener('ended', onDisconnect, { once: true });
      source.connect(capture);
      capture.connect(context.destination);
      return session;
    } catch (error) {
      void mic.then(stream => stream.getTracks().forEach(track => track.stop()), () => {});
      void context.close().catch(() => {});
      throw error;
    }
  }

  listen() {
    if (!this.abort.signal.aborted) this.capture.port.postMessage('listen');
  }

  hush() { this.capture.port.postMessage('hush'); }

  async transcribe(clip: ArrayBuffer) {
    const { transcript } = await api<{ transcript: string }>('/voice-chess/transcribe', {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: clip, signal: this.abort.signal,
    });
    return transcript;
  }

  close() {
    this.abort.abort();
    this.hush();
    this.capture.port.onmessage = null;
    this.stream.getTracks().forEach(track => track.stop());
    void this.context.close().catch(() => {});
  }
}

export class VoicePlayback {
  private readonly element = new Audio();
  private unlocking?: Promise<void>;
  private unlocked = false;
  private lastClip?: { text: string; bytes: Blob };

  unlock(nextText?: string) {

    if (this.unlocked || this.unlocking || nextText !== undefined && this.lastClip?.text === nextText) return;
    const silence = new Uint8Array(wav(new Float32Array(800), 16_000));
    this.element.src = 'data:audio/wav;base64,' + btoa(String.fromCharCode(...silence));
    this.unlocking = this.element.play()
      .then(() => { this.unlocked = true; })
      .catch(() => {  })
      .finally(() => { this.unlocking = undefined; });
  }

  async say(text: string, signal: AbortSignal, onPlaying: () => void) {
    let bytes = this.lastClip?.text === text ? this.lastClip.bytes : undefined;
    if (!bytes) {
      const response = await fetch('/api/voice-chess/say', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }), signal,
      });
      if (!response.ok) throw new Error('Local voice unavailable');
      bytes = await response.blob();
      this.lastClip = { text, bytes };
    }
    if (this.unlocking) {
      await Promise.race([this.unlocking, new Promise(resolve => setTimeout(resolve, 1500))]);
    }
    signal.throwIfAborted();
    const src = URL.createObjectURL(bytes);
    const player = this.element;
    await new Promise<void>((resolve, reject) => {
      let done = false;
      const finish = (error?: unknown) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        player.onplaying = player.onended = player.onerror = null;
        player.pause();
        player.removeAttribute('src');
        player.load();
        URL.revokeObjectURL(src);
        if (error) reject(error);
        else resolve();
      };
      const cancel = () => finish(signal.reason);
      const timer = setTimeout(() => finish(new Error('Audio playback timed out')), 30_000);
      signal.addEventListener('abort', cancel, { once: true });
      player.onplaying = () => { this.unlocked = true; onPlaying(); };
      player.onended = () => finish();
      player.onerror = () => finish(new Error('Audio could not be decoded'));
      player.src = src;
      player.play().catch(error => {
        if (!done) this.unlocked = false;
        finish(error);
      });
    });
  }

  close() {
    this.element.pause();
    this.element.removeAttribute('src');
    this.element.load();
  }
}
