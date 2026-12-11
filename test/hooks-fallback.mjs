/**
 * Resolve only the two always-available DSH runtime packages; deliberately
 * leave `@deepseek-ai/dsh-tools` and `@deepseek-ai/dsh-llm` unresolvable so the
 * fallback path in `registerTools()` is exercised.
 */
const map = {
  "@deepseek-ai/dsh-typert-protocol": "./stubs/typert-protocol.mjs",
  "@deepseek-ai/cordis": "./stubs/cordis.mjs",
};

export async function resolve(specifier, context, next) {
  if (map[specifier]) return { url: new URL(map[specifier], import.meta.url).href, shortCircuit: true };
  return next(specifier, context);
}
