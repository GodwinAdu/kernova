/**
 * A pgvector column takes vectors of one size, set when its table was made. An embedding model with
 * another size (1536 for OpenAI's small one, 3072 for Gemini's) must not cost the user the memory.
 */

/** Whether Postgres refused a query because its vector doesn't fit the table's column */
export function isWrongVectorSize(err: unknown): boolean {
  return /expected \d+ dimensions, not \d+|different vector dimensions/.test(String((err as Error)?.message ?? ''));
}

/** What to tell the developer, once: the memories are kept, and how to get search by meaning back */
export function wrongVectorSizeAdvice(table: string, size: number): string {
  return `[memory] The embedding model makes vectors of ${size} numbers, which don't fit the table "${table}". `
    + 'Memories are saved and found by their words, not by meaning. To search by meaning, use an embedding model '
    + `of the table's size, or set "vectorDimensions: ${size}" and a new "table" in the memory config.`;
}
