/** The AI services a household can save a key for, in the order Settings offers them, and how each is named to people. */
import type { AiProvider } from './bank-email';

export const AI_PROVIDERS: readonly AiProvider[] = [
  'anthropic',
  'openrouter',
  'groq',
  'gemini',
  'nvidia',
];

export const PROVIDER_NAME: Record<AiProvider, string> = {
  anthropic: 'Anthropic (Claude Haiku)',
  openrouter: 'OpenRouter (free models)',
  groq: 'Groq',
  gemini: 'Google Gemini',
  nvidia: 'NVIDIA (build.nvidia.com)',
};

/** The name on its own, for a sentence that already says what kind of service it is. */
export const PROVIDER_SHORT: Record<AiProvider, string> = {
  anthropic: 'Anthropic',
  openrouter: 'OpenRouter',
  groq: 'Groq',
  gemini: 'Gemini',
  nvidia: 'NVIDIA',
};

export const isAiProvider = (v: unknown): v is AiProvider =>
  typeof v === 'string' && (AI_PROVIDERS as readonly string[]).includes(v);

/** Which models a key's questions go to, in a few words for its card in Settings (the exact list comes from the key's own models). */
export const MODEL_ORDER: Record<AiProvider, string> = {
  anthropic: 'Claude Haiku (the cheapest current Claude; others if it is missing)',
  openrouter:
    'ERNIE 5.5 Flash and Nemotron 3 Ultra 550B first (free versions where offered), then free models, larger first; the next when one is busy',
  groq: 'Llama 3.3 70B first, then GPT-OSS 120B, Llama 4 and smaller ones',
  gemini: 'The newest stable Gemini Flash, then older Flash models',
  nvidia:
    'Strongest first: Nemotron 3 Ultra 550B, Mistral Large 4, Step 5, then DeepSeek V3.x, Kimi K2, Llama 4 Maverick and the rest; the next when one is slow or busy',
};
