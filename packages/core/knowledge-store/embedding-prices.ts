// Embedding prices, for the usage read's cost column.
//
// ESTIMATES. These are list prices in USD per 1M input tokens, copied by hand
// from each provider's public pricing page; they are not fetched at runtime and
// they go stale. The figure a team is actually billed is on its provider's
// invoice: discounts, free tiers, gateway markups and price changes are not
// reflected here. A model that is not listed has no price, and its cost is
// reported as unknown, never as 0.
//
// Override or extend per deployment with VOYAGE_PRICE_TABLE, a JSON object of
// model id to USD per 1M tokens (the same variable the admin usage read uses).

type Env = Record<string, string | undefined>;

export type EmbeddingPriceTable = Record<string, number>;

/** USD per 1M input tokens, by model id. Estimates: see the header. */
export const EMBEDDING_PRICES_PER_1M: Readonly<EmbeddingPriceTable> = Object.freeze({
  // Voyage (voyageai.com/pricing)
  'voyage-code-3': 0.18,
  'voyage-3-large': 0.18,
  'voyage-3.5': 0.06,
  'voyage-3.5-lite': 0.02,
  'voyage-context-3': 0.18,
  // OpenAI (openai.com/api/pricing); OpenRouter routes these as `openai/<id>`.
  'text-embedding-3-small': 0.02,
  'text-embedding-3-large': 0.13,
  'text-embedding-ada-002': 0.1,
  // OpenRouter (openrouter.ai/models?output_modalities=embeddings)
  'qwen/qwen3-embedding-8b': 0.01,
});

/** The built-in table with VOYAGE_PRICE_TABLE's positive numbers on top. Malformed JSON: the built-in table. */
export function embeddingPriceTable(env: Env = process.env): EmbeddingPriceTable {
  const out: EmbeddingPriceTable = { ...EMBEDDING_PRICES_PER_1M };
  try {
    const parsed = JSON.parse(env.VOYAGE_PRICE_TABLE ?? '{}');
    for (const [model, price] of Object.entries(parsed ?? {})) {
      if (typeof price === 'number' && Number.isFinite(price) && price > 0) out[model] = price;
    }
  } catch {
    // the built-in table only
  }
  return out;
}

/**
 * The price for a model id, or null. A routed id (`openai/text-embedding-3-large`
 * on OpenRouter) falls back to its last segment when the full id is not listed.
 */
export function embeddingPricePer1M(model: string, table: EmbeddingPriceTable): number | null {
  if (Object.hasOwn(table, model)) return table[model];
  const bare = model.slice(model.lastIndexOf('/') + 1);
  return bare !== model && Object.hasOwn(table, bare) ? table[bare] : null;
}
