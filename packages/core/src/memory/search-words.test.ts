import { describe, it, expect } from 'vitest';
import { findByWords, searchWords } from './search-words.js';

describe('searchWords', () => {
  it('keeps the words that say what is looked for, the longest first', () => {
    expect(searchWords("What's my cat's name?")).toEqual(['name', 'cat']);
    expect(searchWords('Tell me about the Accra office, please!')).toEqual(['office', 'accra']);
    expect(searchWords("I don't know if they've said")).toEqual(['said']);
  });

  it('keeps other languages, accents and one-letter words that mean something', () => {
    expect(searchWords('Où est mon café ?')).toContain('café');
    expect(searchWords('猫')).toEqual(['猫']);
  });

  it('searches for a few words of a long message, and none of an empty one', () => {
    expect(searchWords(Array.from({ length: 50 }, (_, i) => `word${i}`).join(' '))).toHaveLength(8);
    expect(searchWords('?!')).toEqual([]);
  });
});

describe('findByWords', () => {
  const rows = [{ id: '1', text: 'cat' }, { id: '2', text: 'cat name' }];
  const search = async (word: string) => rows.filter(r => r.text.includes(word));

  it('gives each result once, the ones with the most words first', async () => {
    const found = await findByWords('my cat name', search, r => r.id);
    expect(found.map(f => [f.result.id, f.matched])).toEqual([['2', 1], ['1', 0.5]]);
  });

  it('does not repeat a search for a single word', async () => {
    expect(await findByWords('cat', search, r => r.id)).toEqual([]);
  });
});
