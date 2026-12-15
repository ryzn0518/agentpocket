// Core methods are discovered at runtime; older installations keep working.
export class HerdrFeatures {
  private cache: { expires: number; result: Promise<Set<string>> } | undefined;
  constructor(private readonly discover: () => Promise<unknown>) {}
  async has(name: string) {
    if (!this.cache || this.cache.expires <= Date.now()) {
      this.cache = {
        expires: Date.now() + 60_000,
        result: this.discover()
          .then((value) => {
            const methods = (value as { methods?: { name: string }[] })
              ?.methods;
            return new Set(
              Array.isArray(methods) ? methods.map((m) => m.name) : [],
            );
          })
          .catch(() => new Set<string>()),
      };
    }
    return (await this.cache.result).has(name);
  }
}
