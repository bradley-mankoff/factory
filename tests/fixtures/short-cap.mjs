/**
 * Makes one long timer of the process under test short, so a test proves a cap of minutes in
 * seconds. The Gemini bridge takes no cap under a minute (it reads one as its own default of
 * five), so its settings alone cannot make it short enough to wait for.
 *
 * It loads through NODE_OPTIONS=--import. SHORT_CAP_FROM_MS names the timer by its exact length
 * and SHORT_CAP_TO_MS says how long it lasts instead. Every other timer keeps its length, so a
 * test names a cap of a length nothing else in the process waits for.
 */
const real = globalThis.setTimeout;
const from = Number(process.env.SHORT_CAP_FROM_MS);
const to = Number(process.env.SHORT_CAP_TO_MS);

const short = (run, ms, ...args) => real(run, ms === from ? to : ms, ...args);

// util.promisify finds the promise form of setTimeout on the function itself.
globalThis.setTimeout = Object.defineProperties(short, Object.getOwnPropertyDescriptors(real));
