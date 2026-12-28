/**
 * Word search that copes with questions. Memory stores look for a query as it was written, so
 * "What's my cat's name?" finds nothing in "The cat is called Pixel". These look for the words
 * that matter instead, in any store.
 */

/** English words that don't say what is being looked for (and what's left of "don't", "I've", "we'll") */
const COMMON = new Set([
  'about am an and any are as at be been but by can could did do does for from had has have he her here him his how',
  'if in into is it its just know let like may me might mine must my no not of on or our please remember say shall she',
  'should so some tell than that the their them then there these they this those to us was we were what when where',
  'which who whom whose why will with would you your yours',
  'aren couldn didn doesn don hadn hasn haven isn ll re shouldn ve wasn weren won wouldn',
].join(' ').split(' '));

/** A long message would search for every word it has */
const MOST_WORDS = 8;

/** The words of a query worth looking for, the longest (most telling) first */
export function searchWords(query: string): string[] {
  const words = new Set(query.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []);
  return [...words]
    // One letter is what's left of "what's"; in Chinese or Japanese it can be a whole word
    .filter(word => (word.length > 1 || word > '\x7f') && !COMMON.has(word))
    .sort((a, b) => b.length - a.length)
    .slice(0, MOST_WORDS);
}

/**
 * What any of the query's words find, the results with the most of them first. For when the query as
 * it was written found nothing.
 *
 * @param search - Looks for one word in the store
 * @returns Each result once, with the share of the words it has (0-1)
 */
export async function findByWords<T>(
  query: string,
  search: (word: string) => Promise<T[]>,
  idOf: (result: T) => string,
): Promise<Array<{ result: T; matched: number }>> {
  const words = searchWords(query);
  // A single word is the query as it was written
  if (words.length === 1 && words[0] === query.trim().toLowerCase()) return [];

  const found = new Map<string, { result: T; count: number }>();
  for (const results of await Promise.all(words.map(search))) {
    for (const result of results) {
      const seen = found.get(idOf(result));
      if (seen) seen.count++;
      else found.set(idOf(result), { result, count: 1 });
    }
  }
  return [...found.values()]
    .sort((a, b) => b.count - a.count)
    .map(({ result, count }) => ({ result, matched: count / words.length }));
}
