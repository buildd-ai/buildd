import { describe, expect, it } from 'bun:test';
import { EMBEDDING_PRICES_PER_1M, embeddingPriceTable, embeddingPricePer1M } from '../knowledge-store/embedding-prices';

describe('embedding price table (estimates)', () => {
  it('prices the default Voyage model and the common OpenAI models', () => {
    expect(EMBEDDING_PRICES_PER_1M['voyage-code-3']).toBeGreaterThan(0);
    expect(EMBEDDING_PRICES_PER_1M['text-embedding-3-large']).toBeGreaterThan(0);
    expect(EMBEDDING_PRICES_PER_1M['text-embedding-3-small']).toBeGreaterThan(0);
  });

  it('looks a routed id up by its model name when the full id is not listed', () => {
    const t = embeddingPriceTable({});
    expect(embeddingPricePer1M('openai/text-embedding-3-large', t)).toBe(EMBEDDING_PRICES_PER_1M['text-embedding-3-large']);
    expect(embeddingPricePer1M('text-embedding-3-large', t)).toBe(EMBEDDING_PRICES_PER_1M['text-embedding-3-large']);
  });

  it('an unknown model has no price, never 0', () => {
    expect(embeddingPricePer1M('someone/unknown-embed', embeddingPriceTable({}))).toBeNull();
  });

  it('VOYAGE_PRICE_TABLE overrides and extends the defaults; bad values are ignored', () => {
    const t = embeddingPriceTable({ VOYAGE_PRICE_TABLE: '{"voyage-code-3":0.5,"qwen/qwen3-embedding-8b":0.01,"bad":"x","zero":0}' });
    expect(t['voyage-code-3']).toBe(0.5);
    expect(embeddingPricePer1M('qwen/qwen3-embedding-8b', t)).toBe(0.01);
    expect(t.bad).toBeUndefined();
    expect(t.zero).toBeUndefined();
    expect(embeddingPriceTable({ VOYAGE_PRICE_TABLE: 'not json' })).toEqual({ ...EMBEDDING_PRICES_PER_1M });
  });
});

describe('OpenRouter embedding models', () => {
  it('prices qwen/qwen3-embedding-8b by its routed id', () => {
    expect(embeddingPricePer1M('qwen/qwen3-embedding-8b', embeddingPriceTable({}))).toBe(0.01);
  });
});
