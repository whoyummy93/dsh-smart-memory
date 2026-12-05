/** Test stub: the Typert protocol surface used by index.js. */
export const Remote = () => (target, context) => {
  if (context && typeof context.addInitializer === "function") context.addInitializer(() => {});
  return target;
};

export class TypertRemoteService {
  constructor(ctx, key) {
    this.ctx = ctx;
    this.serviceKey = key;
  }
}
