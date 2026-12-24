const SQUARE = /\b([a-h])([1-8])\b/gi;

const APART = /\b(to|on|from|takes|and|is|at)\s+([a-h])\s([1-8])\b(?!\s*(?:-|minute|point|move|second|game|percent))/gi;

export const forVoice = (text: string): string => text
  .replace(APART, (_m, word: string, file: string, rank: string) => `${word} ${file.toUpperCase()}-${rank}`)
  .replace(SQUARE, (_m, file: string, rank: string) => `${file.toUpperCase()}-${rank}`)

  .replace(/(^|[.,:;]\s*|\b(?:Then|White|Black|You|I|play|played)\s+)([a-h]) takes\b/g, (_m, before: string, file: string) => `${before}${file.toUpperCase()}-pawn takes`)
  .replace(/\bon ([a-h]) (to|takes)\b/g, (_m, file: string, word: string) => `on the ${file.toUpperCase()}-file ${word}`)
  .replace(/\bon ([1-8]) (to|takes)\b/g, (_m, rank: string, word: string) => `on rank ${rank} ${word}`);
