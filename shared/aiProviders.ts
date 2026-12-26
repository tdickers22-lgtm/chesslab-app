export interface AiProvider {
  id: string; label: string;

  base: string;

  keys: string;
  note?: string;

  siteNote?: string;

  prefer: RegExp[];

  keyless?: true;
}
export const AI_PROVIDERS: readonly AiProvider[] = [
  { id: 'openai', label: 'OpenAI', base: 'https://api.openai.com/v1', keys: 'platform.openai.com/api-keys', note: 'A ChatGPT plan does not include a key. With ChatGPT Plus, install Codex and sign in there instead.', siteNote: 'A ChatGPT plan does not include a key. The app for Mac and Windows can use the plan itself, through Codex.', prefer: [/^gpt-[\d.]+$/, /^gpt-[\d.]+-(?!.*(mini|nano|pro))/, /^gpt-/] },
  { id: 'google', label: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', keys: 'aistudio.google.com/apikey', note: 'Google gives free keys with a daily limit.', prefer: [/gemini-[\d.]+-flash$/, /gemini-[\d.]+-pro$/, /gemini-[\d.]+-flash(?!.*(lite|image|live|tts))/, /gemini/] },
  { id: 'anthropic', label: 'Anthropic Claude', base: 'https://api.anthropic.com', keys: 'platform.claude.com/settings/keys', note: 'A Claude plan does not include a key. With Claude Pro, install Claude Code and sign in there instead.', siteNote: 'A Claude plan does not include a key. The app for Mac and Windows can use the plan itself, through Claude Code.', prefer: [/^claude-opus-[\d-]+$/, /^claude-sonnet-[\d-]+$/, /^claude-/] },
  { id: 'openrouter', label: 'OpenRouter', base: 'https://openrouter.ai/api/v1', keys: 'openrouter.ai/keys', note: 'One key for nearly every model.', prefer: [/^anthropic\/claude-sonnet-[\d.]+$/, /^openai\/gpt-[\d.]+$/, /^google\/gemini-[\d.]+-flash$/] },
  { id: 'xai', label: 'xAI Grok', base: 'https://api.x.ai/v1', keys: 'console.x.ai', prefer: [/^grok-[\d.-]+$/, /^grok-(?!.*(mini|image|code))/, /^grok/] },
  { id: 'deepseek', label: 'DeepSeek', base: 'https://api.deepseek.com/v1', keys: 'platform.deepseek.com/api_keys', prefer: [/^deepseek-chat$/, /^deepseek/] },
  { id: 'mistral', label: 'Mistral', base: 'https://api.mistral.ai/v1', keys: 'console.mistral.ai/api-keys', prefer: [/^mistral-large-latest$/, /^mistral-medium-latest$/, /^mistral/] },
  { id: 'groq', label: 'Groq', base: 'https://api.groq.com/openai/v1', keys: 'console.groq.com/keys', note: 'Free keys with a daily limit.', prefer: [/gpt-oss-120b/, /llama.*70b/, /qwen/] },
  { id: 'local', label: 'On this computer (Ollama)', base: 'http://127.0.0.1:11434/v1', keys: '', note: 'Free and private. Needs Ollama with a model. Small models explain less well.', prefer: [/qwen/, /llama/, /gemma/, /mistral/], keyless: true },
  { id: 'other', label: 'Another service', base: '', keys: '', note: 'Any address that speaks the OpenAI chat format.', prefer: [], keyless: true },
];
export const aiProvider = (id: string): AiProvider | undefined => AI_PROVIDERS.find((p) => p.id === id);

const NOT_CHAT = /embed|tts|whisper|image|audio|realtime|moderation|dall|sora|transcribe|rerank|ocr|guard|veo|imagen|lyria|robotics|computer-use|deep-research|instruct$|babbage|davinci|aqa/i;

export function chatModels(provider: string, ids: readonly string[]): string[] {
  const list = [...new Set(ids.map((x) => x.replace(/^models\//, '')))].filter((x) => x && !NOT_CHAT.test(x));
  const prefer = aiProvider(provider)?.prefer ?? [];
  const rank = (x: string) => { const i = prefer.findIndex((re) => re.test(x)); return i < 0 ? prefer.length : i; };

  return list.sort((a, b) => rank(a) - rank(b) || b.localeCompare(a, 'en', { numeric: true }));
}

export interface AiAccountView { provider: string | null; label: string | null; model: string | null; base: string | null; hasKey: boolean; keyEnd: string | null; models: string[] }
