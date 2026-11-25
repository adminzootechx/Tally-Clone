/** Small seeded generator so property tests repeat exactly. */
export function rng(seed: number) {
  let s = seed % 2147483647 || 1;
  const next = () => (s = (s * 16807) % 2147483647) / 2147483647;
  return {
    next,
    int: (a: number, b: number) => a + Math.floor(next() * (b - a + 1)),
    pick: <T>(xs: T[]): T => xs[Math.floor(next() * xs.length)],
  };
}
