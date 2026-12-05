/** Resolve DSH runtime packages to local stubs during the host smoke test. */
const map = {
  "@deepseek-ai/dsh-typert-protocol": "./stubs/typert-protocol.mjs",
  "@deepseek-ai/cordis": "./stubs/cordis.mjs",
  "@deepseek-ai/dsh-tools": "./stubs/dsh-tools.mjs",
  "@deepseek-ai/dsh-llm": "./stubs/dsh-llm.mjs",
};

export async function resolve(specifier, context, next) {
  if (map[specifier]) return { url: new URL(map[specifier], import.meta.url).href, shortCircuit: true };
  return next(specifier, context);
}
