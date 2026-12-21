// Control only the benchmark replay. Read-only checks never issue a broadcast.
/* eslint-disable @typescript-eslint/no-require-imports -- Node loads the repository's N-API addon. */
const { iRacingSdkNode } = require('../../../../build/Release/irsdk_node.node');
const { createInterface } = require('node:readline');
const { setTimeout: delay } = require('node:timers/promises');
const sdk = new iRacingSdkNode();
const start = 110000;
const types = {
  1: Int8Array,
  2: Int32Array,
  3: Int32Array,
  4: Float32Array,
  5: Float64Array,
};
const keys = [
  'IsReplayPlaying',
  'IsOnTrack',
  'ReplayFrameNum',
  'ReplayPlaySpeed',
  'ReplaySessionTime',
  'SessionNum',
  'CamCarIdx',
  'CamGroupNumber',
  'CamCameraNumber',
  'PlayerCarIdx',
];

function sample() {
  if (!sdk.waitForData(1000)) throw Error('No iRacing data');
  const vars = sdk.getTelemetryData();
  const state = Object.fromEntries(
    keys.map((key) => {
      const { varType, value } = vars[key];
      return [key, new types[varType](value)[0]];
    })
  );
  if (
    !state.IsReplayPlaying ||
    state.IsOnTrack ||
    state.SessionNum !== 2 ||
    state.CamCarIdx !== 21 ||
    state.PlayerCarIdx !== 21 ||
    state.CamGroupNumber !== 9 ||
    state.CamCameraNumber !== 1
  )
    throw Error(
      'Expected race session 2, car index 21, cockpit 9/1. Observed ' +
        JSON.stringify(state)
    );
  return state;
}

function checkSession() {
  const info = sdk.getSessionData();
  if (!/SimMode: replay\b/.test(info) || !/SubSessionID: 88317143\b/.test(info))
    throw Error('Expected iRacing replay 88317143');
}

async function main() {
  if (!sdk.startSDK()) throw Error('iRacing disconnected');
  const input = createInterface({ input: process.stdin });
  try {
    for await (const command of input) {
      const state = sample();
      if (command !== 'check' || !state.ReplayPlaySpeed) checkSession();
      if (command === 'seek' || command.startsWith('restore ')) {
        const frame =
          command === 'seek' ? start : Number(command.split(' ')[1]);
        if (!Number.isSafeInteger(frame) || frame < 0)
          throw Error('Invalid frame');
        sdk.broadcast(3, 0, 0);
        await delay(300);
        checkSession();
        sdk.broadcast(4, 0, frame);
        await delay(1400);
        const reached = sample();
        if (
          reached.ReplayPlaySpeed ||
          Math.abs(frame - reached.ReplayFrameNum) > 2
        )
          throw Error('Replay seek failed');
      } else if (command === 'play') {
        if (state.ReplayPlaySpeed || Math.abs(state.ReplayFrameNum - start) > 2)
          throw Error('Unexpected start');
        sdk.broadcast(3, 1, 0);
        await delay(200);
      } else if (command !== 'check') throw Error('Unknown command');
      console.log(
        'DATA' + JSON.stringify(command === 'check' ? state : sample())
      );
    }
  } finally {
    input.close();
    sdk.stopSDK();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
