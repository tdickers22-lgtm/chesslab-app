import type { BackendName } from './types';

export function modelLabel(model: string): string {
  const m = /^gpt-(\d+(?:\.\d+)*)(?:-(.+))?$/i.exec(model.trim());
  if (!m) return model;
  const rest = (m[2] ?? '').split('-').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1));
  return [`GPT-${m[1]}`, ...rest].join(' ');
}

export function backendLabel(backend: BackendName, model?: string | null): string {
  switch (backend) {
    case 'cli': case 'api': return 'Claude';
    case 'codex': return modelLabel(model || 'gpt-6.2-astra');
    case 'key': return model ? modelLabel(model.split('/').pop()!) : 'your AI account';
    case 'ollama': return 'the local model';
    case 'fake': return 'the test backend';
    default: return 'the engine card';
  }
}
