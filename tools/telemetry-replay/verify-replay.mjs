import { startVitest } from 'vitest/node';

// Keep this selection aligned with the Replay job in ci.yml. Other replay
// specs have different prerequisites, including a private fuel recording.
const suites = [
  'tools/telemetry-replay/fuel-history.replay.spec.tsx',
  'tools/telemetry-replay/humidity.replay.spec.tsx',
  'tools/telemetry-replay/pit-lane-reset.replay.spec.ts',
  'tools/telemetry-replay/shift-light.replay.spec.tsx',
];

const vitest = await startVitest(suites, {
  watch: false,
  coverage: { enabled: false },
  maxWorkers: 4,
  env: { IRDASHIES_TEST_CURATED_REPLAY: '1' },
});

// Vitest normally succeeds when a filter matches only some files or a
// describe.skipIf gate skips the tests in a matched file.
const modules = vitest.state.getTestModules();
for (const suite of suites) {
  const file = modules.find((test) => test.relativeModuleId === suite);
  const tests = file ? [...file.children.allTests()] : [];
  if (!tests.length || tests.some((test) => test.result().state !== 'passed')) {
    console.error(`Expected every curated replay test to pass in ${suite}`);
    process.exitCode = 1;
  }
}
