/**
 * Choosing which model to ask. Providers retire models without warning (a retired name answers 404), so the reader asks the provider
 * which models the key can use and picks the best available one, falling back to a built-in name only when the list cannot be read.
 * Pure: the worker supplies `fetch`.
 */
import {
  ANTHROPIC_VERSION,
  NVIDIA_API,
  buildAiChat,
  parseJsonLoosely,
  type AiProvider,
} from './bank-email';

export interface ModelsHttp {
  url: string;
  init: { method: 'GET'; headers: Record<string, string> };
}

export function modelsRequest(provider: AiProvider, apiKey: string): ModelsHttp {
  if (provider === 'anthropic')
    return {
      url: 'https://api.anthropic.com/v1/models?limit=100',
      init: {
        method: 'GET',
        headers: { 'x-api-key': apiKey, 'anthropic-version': ANTHROPIC_VERSION },
      },
    };
  if (provider === 'openrouter')
    return {
      url: 'https://openrouter.ai/api/v1/models',
      init: { method: 'GET', headers: { authorization: `Bearer ${apiKey}` } },
    };
  if (provider === 'nvidia')
    return {
      url: `${NVIDIA_API}/models`,
      init: { method: 'GET', headers: { authorization: `Bearer ${apiKey}` } },
    };
  return provider === 'groq'
    ? {
        url: 'https://api.groq.com/openai/v1/models',
        init: { method: 'GET', headers: { authorization: `Bearer ${apiKey}` } },
      }
    : {
        url: `https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${encodeURIComponent(apiKey)}`,
        init: { method: 'GET', headers: {} },
      };
}

/** Best first. A name matches the first pattern it fits. */
const PREFER: Record<AiProvider, RegExp[]> = {
  // the cheapest current model first (reading a page or an alert needs no more), then the next tiers
  anthropic: [
    /^claude-haiku-5-5$/,
    /^claude-haiku-5/,
    /^claude-sonnet-5-5$/,
    /^claude-haiku-4-5$/,
    /^claude-sonnet-5/,
    /^claude-/,
  ],
  // free models only (see modelNames); larger, instruction-tuned and current ones first, reasoning models last
  openrouter: [
    // the household's chosen order first (see OPENROUTER_CHOSEN: used even when not free)
    /ernie-5\.5-flash/i,
    /nemotron-3-ultra-550b/i,
    /llama-3\.3-70b/,
    /gpt-oss-120b/,
    /qwen3?-.*(235b|72b|32b|30b)/,
    /deepseek.*v3/,
    /gemma-3-27b/,
    /mistral-(small|nemo|7b)/,
    /llama-4/,
    /gpt-oss-20b/,
    /gemma-3/,
    /llama-3/,
    /deepseek/,
  ],
  groq: [
    /^llama-3\.3-70b/,
    /^openai\/gpt-oss-120b$/,
    /^meta-llama\/llama-4-(maverick|scout)/,
    /^llama-3\.1-70b/,
    /^qwen/,
    /^openai\/gpt-oss-20b$/,
    /^llama-3\.1-8b-instant$/,
    /^llama/,
  ],
  // the strongest general models first (all answer plain JSON without a long "thinking" preamble), then fast solid ones; the call moves
  // on to the next when one is slow or busy, so a strong model costs nothing when the service is quiet
  nvidia: [
    // the household's chosen order (matched on the model's own name, whatever the publisher prefix)
    /nemotron-3-ultra-550b/i,
    /mistral-large-4/i,
    /step-5/i,
    // then the strongest general models
    /^deepseek-ai\/deepseek-v3\.[1-9]/,
    /^moonshotai\/kimi-k2-instruct/,
    /^meta\/llama-4-maverick/,
    /^qwen\/qwen3-(coder-)?(480b|235b)/,
    /^mistralai\/mistral-(large|medium)/,
    /^deepseek-ai\/deepseek-v3/,
    /^meta\/llama-3\.3-70b-instruct$/,
    /^nvidia\/llama-3\.3-nemotron-super-49b/,
    /^openai\/gpt-oss-120b$/,
    /^meta\/llama-3\.1-405b-instruct$/,
    /^meta\/llama-4-scout/,
    /^qwen\/qwen(2\.5|3)-.*(72b|32b)/,
    /^google\/gemma-3-27b/,
    /^meta\/llama-3\.1-70b-instruct$/,
    /^meta\/llama-3\.1-8b-instruct$/,
    /^meta\/llama/,
  ],
  gemini: [
    /^gemini-2\.5-flash$/,
    /^gemini-flash-latest$/,
    /^gemini-2\.5-flash-lite$/,
    /^gemini-2\.0-flash$/,
    /^gemini-2\.0-flash-lite$/,
    /^gemini-.*flash/,
    /^gemini-/,
  ],
};
/** NVIDIA catalogue entries that are not chat models (embedding, ranking, safety, vision, speech, code completion, entity tagging…). */
const NVIDIA_NOT_CHAT =
  /(embed|rerank|retriev|guard|safety|reward|vision|-vl\b|vlm|parse|clip|ocr|asr|tts|riva|cosmos|kosmos|fuyu|neva|paligemma|deplot|streampetr|bge|starcoder|santacoder|codegemma|codellama|gliner|pii|deberta|\bbert|topic-control|jailbreak|translat|canary|parakeet|whisper|-base\b|nemoretriever)/i;

/** Models that cannot answer a text question with JSON. */
const NOT_CHAT =
  /(whisper|tts|guard|embed|image|audio|live|transcri|moderation|imagen|veo|robotics|computer-use|preview|exp)/i;

/**
 * OpenRouter models the household chose to try first even when they are not free (OpenRouter then charges the account's credit; with
 * no credit it refuses and the next, free model answers). Their free variant (":free") is used when there is one.
 */
const OPENROUTER_CHOSEN = [/ernie-5\.5-flash/i, /nemotron-3-ultra-550b/i];

/** OpenRouter: the chosen models (see OPENROUTER_CHOSEN), then models with no price for text in and text out, the larger context first. */
function openRouterFree(listJson: unknown): string[] {
  const all = ((listJson as { data?: { id?: string }[] } | null)?.data ?? []).map((m) =>
    String(m.id ?? ''),
  );
  const chosen: string[] = [];
  for (const re of OPENROUTER_CHOSEN) {
    const hits = all.filter((id) => re.test(id));
    const pick = hits.find((id) => id.endsWith(':free')) ?? hits[0];
    if (pick && !chosen.includes(pick)) chosen.push(pick);
  }
  return [...chosen, ...openRouterFreeOnly(listJson).filter((id) => !chosen.includes(id))];
}

function openRouterFreeOnly(listJson: unknown): string[] {
  type M = {
    id?: string;
    context_length?: number;
    pricing?: { prompt?: string; completion?: string };
    architecture?: { input_modalities?: string[]; output_modalities?: string[] };
  };
  const d = (listJson as { data?: M[] } | null)?.data ?? [];
  return d
    .filter((m) => {
      const free =
        String(m.id ?? '').endsWith(':free') ||
        (Number(m.pricing?.prompt) === 0 && Number(m.pricing?.completion) === 0);
      const textIn = m.architecture?.input_modalities?.includes('text') ?? true;
      const textOut = m.architecture?.output_modalities?.every((x) => x === 'text') ?? true;
      return (
        free &&
        textIn &&
        textOut &&
        !/(embed|guard|moderat|whisper|tts|image|audio|vision|-vl\b)/i.test(String(m.id))
      );
    })
    .sort((a, b) => (b.context_length ?? 0) - (a.context_length ?? 0))
    .map((m) => String(m.id));
}

function modelNames(provider: AiProvider, listJson: unknown): string[] {
  if (provider === 'anthropic')
    return ((listJson as { data?: { id?: string }[] } | null)?.data ?? []).map((m) =>
      String(m.id ?? ''),
    );
  if (provider === 'openrouter') return openRouterFree(listJson);
  if (provider === 'nvidia')
    // the catalogue also holds embedding, ranking, safety, vision, speech, code-completion and entity (PII) models: chat models only
    return ((listJson as { data?: { id?: string }[] } | null)?.data ?? [])
      .map((m) => String(m.id ?? ''))
      .filter((id) => !NVIDIA_NOT_CHAT.test(id));
  if (provider === 'groq') {
    const d = (listJson as { data?: { id?: string; active?: boolean }[] } | null)?.data;
    return (d ?? []).filter((m) => m.active !== false).map((m) => String(m.id ?? ''));
  }
  const d = (
    listJson as { models?: { name?: string; supportedGenerationMethods?: string[] }[] } | null
  )?.models;
  return (d ?? [])
    .filter((m) =>
      (m.supportedGenerationMethods ?? ['generateContent']).includes('generateContent'),
    )
    .map((m) => String(m.name ?? '').replace(/^models\//, ''));
}

const version = (n: string) => Number(/^gemini-(\d+(?:\.\d+)?)-/.exec(n)?.[1] ?? 0);

/**
 * Usable models, best first. A provider can list a model its key may no longer call (Gemini lists retired models that answer
 * 404 "no longer available to new users"), so the caller tries these in order (see `resolveWorkingModel`).
 */
/** How likely an NVIDIA model is to read well: instruction-tuned chat models first, then by size (total parameters, e.g. 70b, 1t). */
function nvidiaScore(id: string): number {
  const chat = /(instruct|chat|-it\b|-it-|preview|thinking)/i.test(id) ? 1e6 : 0;
  const sizes = [...id.toLowerCase().matchAll(/(\d+(?:\.\d+)?)([bt])(?![a-z])/g)].map(
    (m) => Number(m[1]) * (m[2] === 't' ? 1000 : 1),
  );
  return chat + (sizes.length ? Math.max(...sizes) : 0);
}

export function rankModels(provider: AiProvider, listJson: unknown): string[] {
  const usable = modelNames(provider, listJson).filter(
    (n) => n && (provider === 'openrouter' || provider === 'nvidia' || !NOT_CHAT.test(n)),
  );
  const out: string[] = [];
  const add = (n: string) => {
    if (!out.includes(n)) out.push(n);
  };
  if (provider === 'gemini') {
    // newest stable flash first: older ones are the first to be withdrawn from new users
    for (const re of [
      /^gemini-\d+(?:\.\d+)?-flash$/,
      /^gemini-flash-latest$/,
      /^gemini-\d+(?:\.\d+)?-flash-lite$/,
    ])
      usable
        .filter((n) => re.test(n))
        .sort((x, y) => version(y) - version(x))
        .forEach(add);
  }
  for (const re of PREFER[provider]) usable.filter((n) => re.test(n)).forEach(add);
  // the rest: for NVIDIA instruction-tuned chat models first, then the larger (more parameters) first, not the catalogue's A-Z
  (provider === 'nvidia'
    ? [...usable].sort((a, b) => nvidiaScore(b) - nvidiaScore(a))
    : usable
  ).forEach(add);
  return out;
}

export function pickModel(provider: AiProvider, listJson: unknown): string | null {
  return rankModels(provider, listJson)[0] ?? null;
}

type Fetch = (
  u: string,
  init?: Record<string, unknown>,
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text?(): Promise<string> }>;

/** How the AI services are reached. The jobs pass the real `fetch`; the tests pass a fake, so nothing here touches the network. */
export type AiFetch = (
  u: string,
  init?: Record<string, unknown>,
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>;

export const realFetch: AiFetch = (u, init) => fetch(u, init as RequestInit | undefined);

/** The model to use for this key, or null when the provider's list cannot be read (the caller then uses its default). */
export async function resolveModel(
  f: Fetch,
  provider: AiProvider,
  apiKey: string,
): Promise<string | null> {
  try {
    const req = modelsRequest(provider, apiKey);
    const res = await f(req.url, req.init as unknown as Record<string, unknown>);
    if (!res.ok) return null;
    return pickModel(provider, await res.json());
  } catch {
    return null;
  }
}

/**
 * The first model that really answers: each candidate gets a one-word question. A rate limit (429) still proves the key and the
 * model are valid, so that model is kept. Null when the list cannot be read or nothing answers (the caller uses its default).
 */
export async function resolveWorkingModel(
  f: Fetch,
  provider: AiProvider,
  apiKey: string,
  opts: { tries?: number } = {},
): Promise<string | null> {
  let ranked: string[];
  try {
    const req = modelsRequest(provider, apiKey);
    const res = await f(req.url, req.init as unknown as Record<string, unknown>);
    if (!res.ok) return null;
    ranked = rankModels(provider, await res.json());
  } catch {
    return null;
  }
  for (const model of ranked.slice(0, opts.tries ?? 6)) {
    try {
      const ping = buildAiChat(
        provider,
        apiKey,
        'Answer with the single word OK.',
        'Say OK.',
        model,
      );
      const r = await f(ping.url, ping.init as unknown as Record<string, unknown>);
      if (r.ok || r.status === 429) return model;
    } catch {
      // try the next one
    }
  }
  return null;
}

/** What each candidate model answered to the one-word question, for the self-test (no key, no personal text). */
export async function probeModels(
  f: Fetch,
  provider: AiProvider,
  apiKey: string,
  tries = 6,
): Promise<{ model: string; status: number; note: string }[]> {
  const out: { model: string; status: number; note: string }[] = [];
  try {
    const req = modelsRequest(provider, apiKey);
    const res = await f(req.url, req.init as unknown as Record<string, unknown>);
    if (!res.ok)
      return [{ model: '(model list)', status: res.status, note: 'the model list was refused' }];
    for (const model of rankModels(provider, await res.json()).slice(0, tries)) {
      const ping = buildAiChat(
        provider,
        apiKey,
        'Answer with the single word OK.',
        'Say OK.',
        model,
      );
      const r = await f(ping.url, ping.init as unknown as Record<string, unknown>);
      const body = r.ok
        ? ''
        : ((await r.text?.().catch(() => '')) ?? '').replace(/\s+/g, ' ').slice(0, 160);
      out.push({ model, status: r.status, note: body });
    }
  } catch (e) {
    out.push({ model: '(error)', status: 0, note: (e as Error).message });
  }
  return out;
}

/** The reason an AI service refused, in plain words and with the way out; null when there is nothing more to add. */
export function aiErrorHint(provider: AiProvider, status: number, body: string): string | null {
  const b = body.toLowerCase();
  if (provider === 'anthropic' && (status === 401 || status === 403))
    return 'Anthropic refused the key. Create a key at console.anthropic.com (API keys) and save it in Settings > Bank emails and AI.';
  if (provider === 'anthropic' && /credit balance/.test(b))
    return 'The Anthropic account has no credit left. Add a few dollars of credit at console.anthropic.com (Billing); reading a rate page costs a fraction of a cent.';
  if (provider === 'anthropic' && (status === 429 || status === 529))
    return 'Anthropic is busy or the rate limit was reached for a moment. Try again in a minute.';
  // every model failed for its own reason (restricted, busy, slow): that says nothing about the key itself
  if (provider === 'openrouter' && b.includes('every free model tried failed'))
    return 'The free models tried were restricted, busy or too slow. The key itself is fine if another page was read. Try again later, or add a small credit on openrouter.ai, or use a free Groq key.';
  if (provider === 'openrouter' && (status === 401 || status === 403))
    return 'OpenRouter refused the key. Create a key at openrouter.ai/keys and save it in Settings > Bank emails and AI.';
  if (provider === 'openrouter' && (status === 402 || status === 429 || status === 503))
    return 'The free models are busy or the free daily limit is used up. They are tried one after another; try again later, or add a small credit on openrouter.ai to raise the limit.';
  if (provider === 'nvidia' && b.includes('every model tried failed'))
    return 'The NVIDIA models tried were slow or busy (the free service queues requests at busy times). The key is fine if any model answered before; the jobs allow each model more time and try more of them. Try again in a few minutes, or let another key take over.';
  if (provider === 'nvidia' && (status === 401 || status === 403))
    return 'NVIDIA refused the key. Create a key at build.nvidia.com (sign in, then "Get API Key"; it starts with nvapi-) and save it in Settings > Bank emails and AI.';
  if (provider === 'nvidia' && (status === 402 || /credit/.test(b)))
    return 'The free NVIDIA credits on this account are used up. Add credits on build.nvidia.com, or let another key in Settings take over.';
  if (provider === 'nvidia' && status === 429)
    return 'NVIDIA’s free limit (requests per minute) was reached for a moment; the job slows down and tries again, or another key takes over.';
  if (status === 403 && /free tier|billing/.test(b))
    return provider === 'gemini'
      ? 'This Gemini key belongs to a Google project that has no free tier. Create a new key in Google AI Studio (aistudio.google.com, "Create API key" in a new project), or use a free Groq key (console.groq.com), and save it in Settings > Bank emails and AI.'
      : 'This key has no free access. Create a new free key and save it in Settings > Bank emails and AI.';
  if (status === 401 || status === 403)
    return 'The key was refused. Check it is current and belongs to the provider chosen in Settings.';
  if (status === 404 && /no longer available|not found/.test(b))
    return 'That model is no longer offered to this key; the job tries the others by itself.';
  if (status === 429)
    return 'The free quota is used up for now; it resets by itself (usually within a minute or a day).';
  return null;
}

export type Answer = {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
  /** the model that gave this answer (OpenRouter fallback) */
  model?: string;
};
type RawFetch = (
  u: string,
  init?: Record<string, unknown>,
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

const answer = (ok: boolean, status: number, text: string, model?: string): Answer => ({
  ok,
  status,
  ...(model ? { model } : {}),
  text: async () => text,
  json: async () => JSON.parse(text) as unknown,
});

/** Whether an OpenAI-style reply holds a JSON answer (a free model may answer 200 with an error, nothing, or prose). */
function usableAnswer(text: string): boolean {
  try {
    const j = JSON.parse(text) as {
      error?: unknown;
      choices?: { message?: { content?: unknown } }[];
    };
    if (j.error) return false;
    const c = j.choices?.[0]?.message?.content;
    return typeof c === 'string' && parseJsonLoosely(c) !== null;
  } catch {
    return false;
  }
}

/**
 * For OpenRouter's free models: asks the first model; if it errors, is rate limited, is gone, or answers something that is not
 * JSON, asks the next, and so on, so one flaky free model never stops the reading. Other providers are called as they are.
 * Every attempt is returned in `tried` of the last answer's text on failure, so the reason shows up in the job's log.
 */
/** Services whose one question is put to several models in turn (the next when one is slow, busy or refuses), not to one found first. */
export const MANY_MODELS: ReadonlySet<AiProvider> = new Set<AiProvider>(['openrouter', 'nvidia']);

export function withModelFallback(
  f: RawFetch,
  provider: AiProvider,
  models: string[],
  opts: {
    maxTries?: number;
    /** until a model has answered in this run, ask this many of the first ones at once and keep the best that answers */
    race?: number;
  } = {},
): (u: string, init?: Record<string, unknown>) => Promise<Answer> {
  // what this run has learned: a model that answered goes first next time, one the service refused (403/404) is not asked again, and
  // one that ran out of time is asked only after the others
  const worked: string[] = [];
  const refused = new Set<string>();
  const slow = new Set<string>();
  return async (u, init) => {
    if (!MANY_MODELS.has(provider) || models.length === 0 || typeof init?.body !== 'string') {
      const r = await f(u, init);
      const t = await r.text();
      return answer(r.ok, r.status, t);
    }
    const body = JSON.parse(init.body) as Record<string, unknown>;
    const notes: string[] = [];
    let last: Answer | null = null;
    const fresh = models.filter((m) => !worked.includes(m) && !refused.has(m));
    const order = [
      ...worked.filter((m) => models.includes(m)),
      ...fresh.filter((m) => !slow.has(m)),
      ...fresh.filter((m) => slow.has(m)),
    ].slice(0, opts.maxTries ?? 5);
    const ask = async (
      model: string,
    ): Promise<{ model: string; a: Answer | null; note: string }> => {
      try {
        const r = await f(u, { ...init, body: JSON.stringify({ ...body, model }) });
        const t = await r.text();
        if (r.ok && usableAnswer(t))
          return { model, a: answer(true, r.status, t, model), note: '' };
        if (r.status === 403 || r.status === 404) refused.add(model);
        return {
          model,
          a: answer(false, r.ok ? 502 : r.status, t),
          note: `${model}: ${r.ok ? 'no JSON answer' : r.status}`,
        };
      } catch (e) {
        const err = e as Error;
        if (
          err.name === 'TimeoutError' ||
          err.name === 'AbortError' ||
          /timeout|aborted/i.test(err.message)
        )
          slow.add(model);
        return { model, a: null, note: `${model}: ${err.message}` };
      }
    };
    const won = (r: { model: string; a: Answer | null }) => {
      if (!worked.includes(r.model)) worked.unshift(r.model);
      slow.delete(r.model);
      return r.a!;
    };
    // nothing has answered yet in this run: the first few are asked at once (each with its own time limit), the best that answers wins
    const race = worked.length === 0 ? Math.min(Math.max(1, opts.race ?? 1), order.length) : 1;
    let next = 0;
    if (race > 1) {
      const results = await Promise.all(order.slice(0, race).map(ask));
      const best = results.find((r) => r.a?.ok);
      if (best) return won(best);
      for (const r of results) {
        notes.push(r.note);
        if (r.a) last = r.a;
      }
      next = race;
    }
    for (const model of order.slice(next)) {
      const r = await ask(model);
      if (r.a?.ok) return won(r);
      notes.push(r.note);
      if (r.a) last = r.a;
    }
    // nothing answered: a refusal's own status, else 504 when every model ran out of time
    const status = last?.status ?? 504;
    const kind = provider === 'openrouter' ? 'free model' : 'model';
    return answer(false, status, `Every ${kind} tried failed (${notes.join('; ')}).`);
  };
}
