// The first import of every node test file (`packages/**/src/**/*.test.ts`; `only-by-test-node.test.mjs`
// checks that none lacks it): a test file started without `test-node.mjs`, by `node --test` or by `node`
// alone, stops here, before any of its code runs. It would have no throwaway home, and write into the
// person's real one: three sessions of a test stood in a real Log as "Working" (#3257).
if (!globalThis[Symbol.for('openagent.test-home')]) {
  throw new Error(
    "Run without scripts/test-node.mjs, this test would write into your real ~/.openagent. From the package's folder, run: node <the repository>/scripts/test-node.mjs dist-test/<file>.test.js",
  )
}
