import { pref } from './settings';

let ctx: AudioContext | null = null;
function ac(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!ctx) { try { ctx = new (window.AudioContext || (window as any).webkitAudioContext)(); } catch { return null; } }
  return ctx;
}

function tone(freq: number, dur: number, type: OscillatorType = 'sine', gain = 0.06) {
  if (!pref('board.sound')) return;
  gain *= pref('board.volume') / 50;
  const c = ac(); if (!c) return;
  if (c.state === 'suspended') c.resume().catch(() => {});
  const osc = c.createOscillator(), g = c.createGain();
  osc.type = type; osc.frequency.value = freq;
  g.gain.setValueAtTime(gain, c.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
  osc.connect(g); g.connect(c.destination);
  osc.start(); osc.stop(c.currentTime + dur);
}

export const sfx = {
  move: () => tone(320, 0.08, 'sine'),
  capture: () => tone(180, 0.12, 'triangle', 0.08),
  check: () => tone(520, 0.14, 'square', 0.05),
  success: () => { tone(660, 0.1); setTimeout(() => tone(880, 0.14), 90); },
  error: () => tone(150, 0.2, 'sawtooth', 0.05),
};

export function moveSound(san?: string) {
  if (!san) return sfx.move();
  if (san.includes('#')) return sfx.success();
  if (san.includes('+')) return sfx.check();
  if (san.includes('x')) return sfx.capture();
  return sfx.move();
}
