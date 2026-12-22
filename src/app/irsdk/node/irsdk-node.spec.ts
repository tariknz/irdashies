import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import * as yaml from 'js-yaml';
import { IRacingSDK } from './irsdk-node';
import { getSdkOrMock } from './get-sdk';
import type { INativeSDK, NativeTelemetryDataView } from '../native';
import type { TelemetryVarList } from '../../../types/irSdk';
import logger from '../../logger';

vi.mock('../../logger', () => ({ default: { error: vi.fn() } }));
vi.mock('js-yaml', async (importOriginal) => {
  const actual = await importOriginal<typeof yaml>();
  return { ...actual, load: vi.fn(actual.load) };
});

// Mock the getSdkOrMock module
vi.mock('./get-sdk', () => ({
  getSdkOrMock: vi.fn().mockResolvedValue({
    startSDK: vi.fn(),
    getSessionData: vi.fn(),
    currDataVersion: 0,
    enableLogging: false,
    stopSDK: vi.fn(),
    isRunning: vi.fn().mockReturnValue(true),
    waitForData: vi.fn().mockReturnValue(true),
    getTelemetryData: vi.fn().mockReturnValue({}),
    getTelemetryVariable: vi.fn(),
    broadcast: vi.fn(),
  } as INativeSDK),
}));

const sessionFixtureDirectories = [
  '1731390354633',
  '1731390745335',
  '1731391056221',
  '1731392546947',
  '1731637331038',
  '1731639076383',
  '1731639563794',
  '1731641231325',
  '1731649593423',
  '1731663455602',
  '1731663749009',
  '1731667156475',
  '1731732047131',
  '1731750041464',
  '1732260478001',
  '1732274253573',
  '1732355190142',
  '1732359661942',
  '1733030013074',
  '1735296198162',
  '1747384033336',
  '1752616787255',
  '1752616787256',
  '1762367281467',
  '1762563786057',
  '1762565848348',
  '1762847139582',
  '1763227688917',
  '1763228431951',
  '1763241199586',
  '1763752236492',
  '1767346240219',
  '1769296540072',
  '1769296545517',
  '1770713899767',
  '1770713906135',
  '1770713920383',
  '1772216560572',
  '1772788167371',
  '1781323503005',
  '1783998516193',
  'GT3 Sprint Arrays',
] as const;

describe('irsdk-node', () => {
  let sdk: IRacingSDK;
  let mockSdk: INativeSDK;

  beforeEach(async () => {
    sdk = new IRacingSDK();
    // Wait for SDK to be ready
    await sdk.ready();
    mockSdk = await getSdkOrMock();
    delete mockSdk.getTelemetryDataView;
    delete mockSdk.getSessionVersionNum;
    vi.clearAllMocks();
    vi.mocked(mockSdk.isRunning).mockReturnValue(true);
    vi.mocked(mockSdk.waitForData).mockReturnValue(true);
    Object.defineProperty(mockSdk, 'currDataVersion', {
      value: 0,
      configurable: true,
    });
  });

  it('decodes shared frame byte ranges and keeps converted values in JS arrays', () => {
    const buffer = new ArrayBuffer(64);
    const bytes = new DataView(buffer);
    bytes.setFloat64(8, 123.5, true);
    bytes.setFloat32(20, 42.25, true);
    bytes.setInt32(24, 1234, true);
    bytes.setInt8(28, 1);
    bytes.setFloat32(33, 0.75, true);
    const variable = (offset: number, length: number, varType: number) => ({
      value: new Uint8Array(buffer, offset, length),
      varType,
    });
    mockSdk.getTelemetryDataView = vi.fn().mockReturnValue({
      SessionTime: variable(8, 8, 5),
      Speed: variable(20, 4, 4),
      SessionTick: variable(24, 4, 2),
      IsOnTrack: variable(28, 1, 1),
      LapDistPct: variable(33, 4, 4),
    } as NativeTelemetryDataView);

    const first = sdk.getTelemetry();
    expect(first.SessionTime.value).toEqual([123.5]);
    expect(first.Speed.value).toEqual([42.25]);
    expect(first.SessionTick.value).toEqual([1234]);
    expect(first.IsOnTrack.value).toEqual([true]);
    expect(first.LapDistPct.value).toEqual([0.75]);
    expect(mockSdk.getTelemetryData).not.toHaveBeenCalled();
    expect(
      Object.values(first).every(({ value }) => Array.isArray(value))
    ).toBe(true);

    const previousValues = first.Speed.value;
    bytes.setFloat32(20, 12.5, true);
    bytes.setInt8(28, 0);
    bytes.setFloat32(33, 0.25, true);
    const next = sdk.getTelemetry();
    expect(next.Speed.value).toBe(previousValues);
    expect(next.Speed.value).toEqual([12.5]);
    expect(next.IsOnTrack.value).toEqual([false]);
    expect(next.LapDistPct.value).toBe(first.LapDistPct.value);
    expect(next.LapDistPct.value).toEqual([0.25]);
  });

  it('reuses one frame object while the variable layout is unchanged', () => {
    const buffer = new ArrayBuffer(16);
    const bytes = new DataView(buffer);
    const variable = (offset: number) => ({
      value: new Uint8Array(buffer, offset, 4),
      varType: 4,
    });
    const layout = {
      Speed: variable(0),
      Throttle: variable(4),
    } as unknown as NativeTelemetryDataView;
    const getTelemetryDataView = vi.fn().mockReturnValue(layout);
    mockSdk.getTelemetryDataView = getTelemetryDataView;

    bytes.setFloat32(0, 10, true);
    const first = sdk.getTelemetry();
    bytes.setFloat32(0, 20, true);
    const next = sdk.getTelemetry();
    expect(next).toBe(first);
    expect(next.Speed.value).toEqual([20]);

    getTelemetryDataView.mockReturnValue({
      Speed: variable(0),
    } as unknown as NativeTelemetryDataView);
    const changed = sdk.getTelemetry();
    expect(changed).not.toBe(first);
    expect(Object.keys(changed)).toEqual(['Speed']);
  });

  it('reuses the parsed session without copying the text while the revision is unchanged', () => {
    let revision = 3;
    mockSdk.getSessionVersionNum = vi.fn(() => revision);
    Object.defineProperty(mockSdk, 'currDataVersion', {
      get: () => revision,
      configurable: true,
    });
    vi.mocked(mockSdk.getSessionData).mockReturnValue(
      'WeekendInfo:\n  TrackID: 1\n'
    );

    const first = sdk.getSessionData();
    expect(sdk.getSessionData()).toBe(first);
    expect(mockSdk.getSessionData).toHaveBeenCalledTimes(1);

    revision = 4;
    vi.mocked(mockSdk.getSessionData).mockReturnValue(
      'WeekendInfo:\n  TrackID: 2\n'
    );
    expect(sdk.getSessionData()?.WeekendInfo?.TrackID).toBe(2);
    expect(mockSdk.getSessionData).toHaveBeenCalledTimes(2);
  });

  it('reads the session text every time when the SDK has no revision call', () => {
    vi.mocked(mockSdk.getSessionData).mockReturnValue(
      'WeekendInfo:\n  TrackID: 1\n'
    );

    const first = sdk.getSessionData();
    expect(sdk.getSessionData()).toBe(first);
    expect(mockSdk.getSessionData).toHaveBeenCalledTimes(2);
  });

  it.each(sessionFixtureDirectories)(
    'should round-trip tracked session data fixture %s',
    async (directory) => {
      const fixturePath = resolve('test-data', directory, 'session.json');
      const fixture = JSON.parse(
        await readFile(fixturePath, 'utf8')
      ) as unknown;

      vi.mocked(mockSdk.getSessionData).mockReturnValue(
        yaml.dump(fixture, { lineWidth: -1 })
      );

      expect(sdk.getSessionData()).toEqual(fixture);
    }
  );

  it('should handle malformed YAML with trailing commas', () => {
    const malformedYaml = `
WeekendInfo:
  TrackName: test track
  TrackID: 123
DriverInfo:
  Drivers:
    - CarIdx: 1
      UserName: test
      AbbrevName: test,  # Trailing comma
      Initials: T
      UserID: 12345
`;

    vi.mocked(mockSdk.getSessionData).mockReturnValue(malformedYaml);

    const result = sdk.getSessionData();

    expect(result?.WeekendInfo?.TrackName).toBe('test track');
    expect(result?.DriverInfo?.Drivers[0]?.UserName).toBe('test');
  });

  it('should handle empty or null values', () => {
    const malformedYaml = `
WeekendInfo:
  TrackName: test track
  TrackID: 123
DriverInfo:
  Drivers:
    - CarIdx: 1
      UserName:     # Empty value
      AbbrevName:   # Empty value
      Initials:     # Empty value
      UserID: 12345
`;

    vi.mocked(mockSdk.getSessionData).mockReturnValue(malformedYaml);

    const result = sdk.getSessionData();

    expect(result?.DriverInfo?.Drivers[0]?.UserName).toBe(null);
    expect(result?.DriverInfo?.Drivers[0]?.AbbrevName).toBe(null);
    expect(result?.DriverInfo?.Drivers[0]?.Initials).toBe(null);
  });

  it('should handle empty value with trailing comma', () => {
    const malformedYaml = `
WeekendInfo:
  TrackName: navarra speedlong
  TrackID: 515
DriverInfo:
  Drivers:
    - CarIdx: 11
      UserName:     
      AbbrevName:  ,  
      Initials:   
      UserID: 1195427
`;

    vi.mocked(mockSdk.getSessionData).mockReturnValue(malformedYaml);

    const result = sdk.getSessionData();

    expect(result?.DriverInfo?.Drivers[0]?.UserName).toBe(null);
    expect(result?.DriverInfo?.Drivers[0]?.AbbrevName).toBe(null);
    expect(result?.DriverInfo?.Drivers[0]?.Initials).toBe(null);
    expect(result?.DriverInfo?.Drivers[0]?.UserID).toBe(1195427);
  });

  it('should handle values containing a literal newline (corrupted DriverSetupName)', () => {
    const malformedYaml = `
WeekendInfo:
  TrackName: nurburgring combinedlong
  TrackID: 264
DriverInfo:
  DriverCarIdx: 44
  DriverCarEstLapTime: 494.6636
  DriverSetupName: setupRoot\\folderA
folderB\\carSetupDir\\setup_name.sto
  DriverSetupIsModified: 0
  DriverSetupLoadTypeName: user
`;

    vi.mocked(mockSdk.getSessionData).mockReturnValue(malformedYaml);

    const result = sdk.getSessionData();

    expect(result?.WeekendInfo?.TrackName).toBe('nurburgring combinedlong');
    expect(result?.DriverInfo?.DriverSetupName).toContain('setupRoot');
    expect(result?.DriverInfo?.DriverSetupName).toContain('setup_name.sto');
    expect(result?.DriverInfo?.DriverSetupIsModified).toBe(0);
    expect(result?.DriverInfo?.DriverSetupLoadTypeName).toBe('user');
  });

  it('should handle quotes in names', () => {
    const malformedYaml = `
WeekendInfo:
  TrackName: navarra speedlong
  TrackID: 515
DriverInfo:
  Drivers:
    - CarIdx: 11
      TeamName: Mike's Team
      UserName: Coolio O'Brien
`;

    vi.mocked(mockSdk.getSessionData).mockReturnValue(malformedYaml);

    const result = sdk.getSessionData();

    expect(result?.DriverInfo?.Drivers[0]?.TeamName).toBe("Mike's Team");
    expect(result?.DriverInfo?.Drivers[0]?.UserName).toBe("Coolio O'Brien");
  });

  it('should handle names beginning with a YAML mapping indicator', () => {
    const malformedYaml = `
DriverInfo:
  Drivers:
    - CarIdx: 13
      UserName: ? ?
      AbbrevName:
      Initials:
`;

    vi.mocked(mockSdk.getSessionData).mockReturnValue(malformedYaml);

    const result = sdk.getSessionData();

    expect(result?.DriverInfo?.Drivers[0]?.UserName).toBe('? ?');
    expect(result?.DriverInfo?.Drivers[0]?.AbbrevName).toBe(null);
  });

  it('should handle the anonymous driver name from irdashies.log', () => {
    const malformedYaml = `
DriverInfo:
  Drivers:
    - CarIdx: 18
      UserName: ? ?
      AbbrevName: ?? ?
      Initials: ?
`;

    vi.mocked(mockSdk.getSessionData).mockReturnValue(malformedYaml);

    const result = sdk.getSessionData();

    expect(result?.DriverInfo?.Drivers[0]?.UserName).toBe('? ?');
    expect(result?.DriverInfo?.Drivers[0]?.AbbrevName).toBe('?? ?');
    expect(result?.DriverInfo?.Drivers[0]?.Initials).toBe('?');
  });

  it('should handle a team name beginning with a YAML sequence indicator', () => {
    const malformedYaml = `
DriverInfo:
  Drivers:
    - CarIdx: 1
      UserName: L M
      TeamID: 469539
      TeamName: - BLACKSUIT - Catteam Agency
      CarNumber: "1"
`;

    vi.mocked(mockSdk.getSessionData).mockReturnValue(malformedYaml);

    const result = sdk.getSessionData();

    expect(result?.DriverInfo?.Drivers[0]?.TeamName).toBe(
      '- BLACKSUIT - Catteam Agency'
    );
    expect(result?.DriverInfo?.Drivers[0]?.CarNumber).toBe('1');
  });

  it('should not consume the next key after a bare mapping indicator', () => {
    const malformedYaml = `
DriverInfo:
  Drivers:
    - CarIdx: 13
      UserName: ?
      AbbrevName: Anonymous
      Initials: A
`;

    vi.mocked(mockSdk.getSessionData).mockReturnValue(malformedYaml);

    const result = sdk.getSessionData();

    expect(result?.DriverInfo?.Drivers[0]?.UserName).toBe('?');
    expect(result?.DriverInfo?.Drivers[0]?.AbbrevName).toBe('Anonymous');
    expect(result?.DriverInfo?.Drivers[0]?.Initials).toBe('A');
  });

  it.each([
    ['TeamName', '@Example Racing'],
    ['Initials', 'Example: Name, E'],
    ['UserName', 'Bob:'],
    ['UserName', 'Bob:\tName'],
    ['TeamName', '[ABC] Racing'],
    ['TeamName', '{ABC} Racing'],
    ['UserName', '&Rapid'],
    ['UserName', '*Rapid'],
    ['UserName', '!Rapid'],
  ])(
    'should preserve unquoted %s text containing YAML syntax',
    (field, value) => {
      vi.mocked(mockSdk.getSessionData).mockReturnValue(
        `DriverInfo:\n  Drivers:\n    - CarIdx: 1\n      ${field}: ${value}\n`
      );
      expect(sdk.getSessionData()?.DriverInfo?.Drivers[0]).toEqual({
        CarIdx: 1,
        [field]: value,
      });
    }
  );

  it.each(['\n', '\r\n'])(
    'should keep YAML comments outside repaired text values with %j endings',
    (newline) => {
      const input = `DriverInfo:
  DriverSetupName: Garage\\C\u001c40_RACE.sto # setup note
  Drivers:
    - Initials: Example: Name # note
      TeamName: @Example Racing\t# team note
      UserName: Bob: # name note
      AbbrevName: ,Example # abbreviation note
    - Initials: ? # anonymous
      TeamName: - Example # indicator note
      UserName: Valid # comment: only
      AbbrevName: , # empty
    - UserName: Example#Name
      TeamName: "@Example # Racing" # quoted note
      Initials: # comment: only
`;
      vi.mocked(mockSdk.getSessionData).mockReturnValue(
        input.replace(/\n/g, newline)
      );
      expect(sdk.getSessionData()?.DriverInfo).toEqual({
        DriverSetupName: 'Garage\\C\u001c40_RACE.sto',
        Drivers: [
          {
            Initials: 'Example: Name',
            TeamName: '@Example Racing',
            UserName: 'Bob:',
            AbbrevName: ',Example',
          },
          {
            Initials: '?',
            TeamName: '- Example',
            UserName: 'Valid',
            AbbrevName: null,
          },
          {
            UserName: 'Example#Name',
            TeamName: '@Example # Racing',
            Initials: null,
          },
        ],
      });
    }
  );

  it('should preserve complete flow collections including multiline and nested values', () => {
    const input = `DriverInfo:
  Drivers:
    - Initials: [one, two] # list note
      AbbrevName: {name: "Example # Name"} # mapping note
      TeamName: [
        {name: "[Example] Racing", count: 2},
        [true, null]
        ]
      UserName: {
        TeamName: "@Example Racing",
        Initials: "Example: Name"
        }
`;
    const expected = yaml.load(input);
    vi.mocked(mockSdk.getSessionData).mockReturnValue(input);
    expect(sdk.getSessionData()).toEqual(expected);
  });

  it.each([
    'Garage\\Track\\C\u001c40_RACE.sto',
    'Garage - Example\r Team\\setup.sto',
    "Garage\\José's 日本語\\@Example: Name\u001c.sto",
    'Garage\\Unicode\u0085\u2028\u2029\u001c.sto',
  ])('should preserve setup path characters in %j', (value) => {
    vi.mocked(mockSdk.getSessionData).mockReturnValue(
      `DriverInfo:\n  DriverSetupName: ${value}\n  DriverSetupIsModified: 0\n`
    );
    expect(sdk.getSessionData()?.DriverInfo).toEqual({
      DriverSetupName: value,
      DriverSetupIsModified: 0,
    });
  });

  it.each(['\n', '\r\n'])(
    'should preserve valid scalars, quotes, paths and multiline YAML with %j endings',
    (newline) => {
      const text = String.raw`WeekendInfo:
  TrackID: 123
  TrackName: Example
  Flag: true
  Optional: null
  Empty: []
DriverInfo:
  DriverSetupName: 'Garage\Track\O''Brien.sto'
  DriverSetupLoadTypeName: user
  Drivers:
    - CarIdx: 1
      TeamName: "@Example: Racing \\ \"quoted\""
      UserName: O'Brien
      AbbrevName: 'Example: Name, E'
      Initials: "E\u001c"
      CarNumber: "001"
    - CarIdx: 2
      TeamName: "Example: , Name"
      UserName: Valid # comment: retained
      Initials: [one, two]
      AbbrevName: {name: Example}
CarSetup:
  Description: |
    real newline
    another line
  Notes: >
    folded text
    continues
`;
      const input = text.replace(/\n/g, newline);
      const expected = yaml.load(input);
      vi.mocked(mockSdk.getSessionData).mockReturnValue(input);
      expect(sdk.getSessionData()).toEqual(expected);
    }
  );

  it('should preserve mapping-like text inside block and multiline quoted scalars', () => {
    const input = `DriverInfo:
  DriverSetupName: |-
    Garage\\setup.sto
    TeamName: @Example Racing
  Drivers:
    - CarIdx: 1
      UserName: "Long name
        TeamName: @Example Racing
        end"
      AbbrevName: 'Long name
        Initials: Example: Name, E
        end'
CarSetup:
  Notes:
    - |
      TeamName: @Example Racing
      DriverSetupName: plain
      unindented path text
`;
    const expected = yaml.load(input);
    vi.mocked(mockSdk.getSessionData).mockReturnValue(input);
    expect(sdk.getSessionData()).toEqual(expected);
  });

  it('should normalize a sibling text field after a sequence-entry block scalar', () => {
    vi.mocked(mockSdk.getSessionData).mockReturnValue(`DriverInfo:
  Drivers:
    - TeamName: |
        TeamName: @Example Racing
      Initials: Example: Name, E
`);
    expect(sdk.getSessionData()?.DriverInfo?.Drivers[0]).toEqual({
      TeamName: 'TeamName: @Example Racing\n',
      Initials: 'Example: Name, E',
    });
  });

  it('should retain existing indicator and leading-comma repairs for other fields', () => {
    vi.mocked(mockSdk.getSessionData).mockReturnValue(`WeekendInfo:
  TrackName: - Example
  TrackDisplayName: ,Example
  TrackID: 123
`);
    expect(sdk.getSessionData()?.WeekendInfo).toEqual({
      TrackName: '- Example',
      TrackDisplayName: ',Example',
      TrackID: 123,
    });
  });

  describe('rejected session input', () => {
    const rejected = 'DriverInfo:\n  Drivers: [\n';
    const recovered = 'DriverInfo:\n  DriverSetupName: Garage\\setup.sto\n';

    const setVersion = (version: number) => {
      Object.defineProperty(mockSdk, 'currDataVersion', { value: version });
    };

    beforeEach(() => {
      vi.mocked(mockSdk.getSessionData).mockReturnValue(rejected);
    });

    it('should parse and log identical rejected input once while continuing native reads', () => {
      for (let poll = 0; poll < 10; poll++) {
        expect(sdk.getSessionData()).toBeNull();
      }
      expect(mockSdk.getSessionData).toHaveBeenCalledTimes(10);
      expect(yaml.load).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it('should retry changed input at the same version and discard stale successful data', () => {
      vi.mocked(mockSdk.getSessionData).mockReturnValue(recovered);
      expect(sdk.getSessionData()?.DriverInfo?.DriverSetupName).toBe(
        'Garage\\setup.sto'
      );
      vi.mocked(mockSdk.getSessionData).mockReturnValue(rejected);
      expect(sdk.getSessionData()).toBeNull();
      expect(sdk.getSessionData()).toBeNull();
      vi.mocked(mockSdk.getSessionData).mockReturnValue(recovered);
      expect(sdk.getSessionData()?.DriverInfo?.DriverSetupName).toBe(
        'Garage\\setup.sto'
      );
      expect(yaml.load).toHaveBeenCalledTimes(3);
      expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it('should refresh the version through the native read before checking the cache', () => {
      vi.mocked(mockSdk.getSessionData).mockImplementation(() => {
        setVersion(5);
        return recovered;
      });
      const first = sdk.getSessionData();
      expect(sdk.currDataVersion).toBe(5);
      expect(sdk.getSessionData()).toBe(first);
      expect(mockSdk.getSessionData).toHaveBeenCalledTimes(2);
      expect(yaml.load).toHaveBeenCalledTimes(1);
    });

    it('should retain only the latest rejected input', () => {
      expect(sdk.getSessionData()).toBeNull();
      vi.mocked(mockSdk.getSessionData).mockReturnValue('WeekendInfo: [\n');
      expect(sdk.getSessionData()).toBeNull();
      vi.mocked(mockSdk.getSessionData).mockReturnValue(rejected);
      expect(sdk.getSessionData()).toBeNull();
      expect(yaml.load).toHaveBeenCalledTimes(3);
    });

    it('should skip identical rejected input across increasing versions and retry on rewind', () => {
      expect(sdk.getSessionData()).toBeNull();
      setVersion(1);
      expect(sdk.getSessionData()).toBeNull();
      setVersion(2);
      expect(sdk.getSessionData()).toBeNull();
      expect(yaml.load).toHaveBeenCalledTimes(1);
      setVersion(1);
      expect(sdk.getSessionData()).toBeNull();
      expect(yaml.load).toHaveBeenCalledTimes(2);
    });

    it('should still reject malformed structure outside the known text fields', () => {
      vi.mocked(mockSdk.getSessionData).mockReturnValue(
        'WeekendInfo:\n  TrackID: bad: value\n'
      );
      expect(sdk.getSessionData()).toBeNull();
      expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it('should recover after a native read throws without returning stale data', () => {
      vi.mocked(mockSdk.getSessionData).mockReturnValue(recovered);
      sdk.getSessionData();
      vi.mocked(mockSdk.getSessionData).mockImplementationOnce(() => {
        throw new Error('PrivateDriver\\setup.sto');
      });
      expect(sdk.getSessionData()).toBeNull();
      expect(sdk.getSessionData()?.DriverInfo?.DriverSetupName).toBe(
        'Garage\\setup.sto'
      );
      expect(yaml.load).toHaveBeenCalledTimes(2);
      expect(logger.error).toHaveBeenCalledWith(
        'There was an error getting session data:',
        { reason: 'session data read failed' }
      );
    });

    it.each([
      'stop',
      'start',
      'disconnect',
      'native reset',
      'version rollback',
      'seek',
      'empty',
    ])('should clear rejected and successful input on %s', (reset) => {
      const resetCache = () => {
        switch (reset) {
          case 'stop':
            sdk.stopSDK();
            break;
          case 'start':
            vi.mocked(mockSdk.isRunning).mockReturnValueOnce(false);
            sdk.startSDK();
            break;
          case 'disconnect':
            vi.mocked(mockSdk.isRunning).mockReturnValueOnce(false);
            expect(sdk.sessionStatusOK).toBe(false);
            break;
          case 'native reset':
            setVersion(-1);
            sdk.waitForData();
            setVersion(5);
            break;
          case 'version rollback':
            setVersion(0);
            break;
          case 'seek':
            mockSdk.seekTapeReplay = vi.fn().mockReturnValue(true);
            mockSdk.getTapeReplayStatus = vi.fn().mockReturnValue({
              position: 0,
              duration: 60,
              speed: 1,
              paused: true,
              ended: false,
            });
            sdk.controlTapeReplay({ type: 'seek', seconds: 0 });
            break;
          case 'empty':
            vi.mocked(mockSdk.getSessionData).mockReturnValueOnce('');
            expect(sdk.getSessionData()).toBeNull();
            break;
        }
      };

      for (const input of [rejected, recovered]) {
        setVersion(5);
        vi.mocked(mockSdk.getSessionData).mockReturnValue(input);
        sdk.getSessionData();
        resetCache();
        vi.mocked(yaml.load).mockClear();
        sdk.getSessionData();
        expect(yaml.load).toHaveBeenCalledTimes(1);
      }
    });

    it('should preserve the rejection cache on an ordinary poll timeout', () => {
      expect(sdk.getSessionData()).toBeNull();
      vi.mocked(mockSdk.waitForData).mockReturnValue(false);
      sdk.waitForData();
      expect(sdk.getSessionData()).toBeNull();
      expect(yaml.load).toHaveBeenCalledTimes(1);
    });

    it('should log safe context without raw session text, exception buffers or paths', () => {
      vi.mocked(mockSdk.getSessionData).mockReturnValue(
        'DriverInfo:\n  DriverSetupName: "Garage\\PrivateDriver\\secret.sto"\n'
      );
      expect(sdk.getSessionData()).toBeNull();
      expect(logger.error).toHaveBeenCalledWith(
        'There was an error getting session data:',
        {
          reason: 'invalid YAML',
          field: 'DriverSetupName',
          line: 2,
          column: expect.any(Number),
        }
      );
      expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toMatch(
        /PrivateDriver|secret|buffer|snippet|stack/
      );
    });

    it('should not include user-controlled error reasons or unknown field names', () => {
      vi.mocked(mockSdk.getSessionData).mockReturnValue(
        'PrivateDriver: !secret value\n'
      );
      expect(sdk.getSessionData()).toBeNull();
      expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toMatch(
        /PrivateDriver|secret|value/
      );
    });
  });

  describe('getTelemetry', () => {
    const TelemetryVar = (
      varType: number,
      value: ArrayBuffer | Uint8Array
    ) => ({
      name: 'Speed',
      description: '',
      unit: '',
      countAsTime: false,
      length: 1,
      varType,
      value,
    });

    it('reads updated values from a reused native frame object', () => {
      const buffer = new ArrayBuffer(4);
      const values = new Float32Array(buffer);
      values[0] = 10;
      const raw = {
        Speed: TelemetryVar(4, buffer),
      } as unknown as TelemetryVarList;
      vi.mocked(mockSdk.getTelemetryData).mockReturnValue(raw);

      expect(sdk.getTelemetry().Speed.value).toEqual([10]);
      values[0] = 20;
      expect(sdk.getTelemetry().Speed.value).toEqual([20]);
    });

    it('refreshes a replaced view and type inside the same native frame', () => {
      const raw = {
        Speed: TelemetryVar(4, new Uint8Array(new Float32Array([12]).buffer)),
      };
      mockSdk.getTelemetryDataView = vi.fn().mockReturnValue(raw);
      const speed = sdk.getTelemetry().Speed.value;
      expect(speed).toEqual([12]);

      raw.Speed.value = new Uint8Array(new Float32Array([7, 8]).buffer);
      expect(sdk.getTelemetry().Speed.value).toBe(speed);
      expect(speed).toEqual([7, 8]);

      raw.Speed.varType = 2;
      expect(sdk.getTelemetry().Speed.value).toEqual(
        Array.from(new Int32Array(raw.Speed.value.buffer))
      );
      expect(speed).toEqual([7, 8]);
    });

    it('keeps outputs distinct when variables change order', () => {
      const Speed = TelemetryVar(4, new Float32Array([12]).buffer);
      const RPM = TelemetryVar(4, new Float32Array([3000]).buffer);
      vi.mocked(mockSdk.getTelemetryData)
        .mockReturnValueOnce({ Speed, RPM } as unknown as TelemetryVarList)
        .mockReturnValueOnce({ RPM, Speed } as unknown as TelemetryVarList);

      const first = sdk.getTelemetry();
      const next = sdk.getTelemetry();
      expect(first.Speed.value).toEqual([12]);
      expect(first.RPM.value).toEqual([3000]);
      expect(next.Speed.value).toEqual([12]);
      expect(next.RPM.value).toEqual([3000]);
    });

    it('reads in-place changes to plain mock arrays', () => {
      const values = [1, 2];
      vi.mocked(mockSdk.getTelemetryData).mockReturnValue({
        Speed: { varType: 4, value: values },
      } as TelemetryVarList);
      const first = sdk.getTelemetry();
      values.splice(0, 2, 3);
      const next = sdk.getTelemetry();
      expect(next.Speed.value).toBe(first.Speed.value);
      expect(next.Speed.value).toEqual([3]);
    });

    it('picks up a new variable layout when the native frame changes', () => {
      const firstBuffer = new ArrayBuffer(4);
      new Float32Array(firstBuffer)[0] = 10;
      vi.mocked(mockSdk.getTelemetryData).mockReturnValue({
        Speed: TelemetryVar(4, firstBuffer),
      } as unknown as TelemetryVarList);
      expect(sdk.getTelemetry().Speed.value).toEqual([10]);

      const secondBuffer = new ArrayBuffer(4);
      new Int32Array(secondBuffer)[0] = 3;
      vi.mocked(mockSdk.getTelemetryData).mockReturnValue({
        Gear: { ...TelemetryVar(3, secondBuffer), name: 'Gear' },
      } as unknown as TelemetryVarList);

      const telemetry = sdk.getTelemetry();
      expect(telemetry.Gear.value).toEqual([3]);
      expect(telemetry.Speed).toBeUndefined();
    });

    it('rebuilds cached keys and views when the data-view frame is replaced', () => {
      const firstBuffer = new ArrayBuffer(4);
      new Float32Array(firstBuffer)[0] = 12.5;
      mockSdk.getTelemetryDataView = vi.fn().mockReturnValue({
        Speed: {
          ...TelemetryVar(4, firstBuffer),
          value: new Uint8Array(firstBuffer),
        },
      } as NativeTelemetryDataView);
      expect(sdk.getTelemetry().Speed.value).toEqual([12.5]);

      const secondBuffer = new ArrayBuffer(4);
      new Int32Array(secondBuffer)[0] = 4;
      mockSdk.getTelemetryDataView = vi.fn().mockReturnValue({
        Gear: {
          ...TelemetryVar(3, secondBuffer),
          name: 'Gear',
          value: new Uint8Array(secondBuffer),
        },
      } as NativeTelemetryDataView);

      const telemetry = sdk.getTelemetry();
      expect(telemetry.Gear.value).toEqual([4]);
      expect(telemetry.Speed).toBeUndefined();
    });

    it('truncates and grows reused arrays on count changes', () => {
      const floats = (values: number[]) => {
        const buffer = new ArrayBuffer(values.length * 4);
        new Float32Array(buffer).set(values);
        return buffer;
      };
      const frame = (values: number[]) =>
        ({
          Speed: TelemetryVar(4, floats(values)),
        }) as unknown as TelemetryVarList;

      vi.mocked(mockSdk.getTelemetryData).mockReturnValue(frame([0.5, 0.25]));
      expect(sdk.getTelemetry().Speed.value).toEqual([0.5, 0.25]);

      vi.mocked(mockSdk.getTelemetryData).mockReturnValue(frame([0.75]));
      const shrunk = sdk.getTelemetry().Speed.value;
      expect(shrunk).toHaveLength(1);
      expect(shrunk).toEqual([0.75]);

      vi.mocked(mockSdk.getTelemetryData).mockReturnValue(frame([1, 2, 4]));
      expect(sdk.getTelemetry().Speed.value).toEqual([1, 2, 4]);
    });

    it('truncates reused arrays when the native data-view layout shrinks', () => {
      const frame = (values: number[]) => {
        const buffer = new ArrayBuffer(values.length * 4);
        new Float32Array(buffer).set(values);
        return {
          Speed: {
            ...TelemetryVar(4, new Uint8Array(buffer)),
            varType: 4,
          },
        } as unknown as NativeTelemetryDataView;
      };

      mockSdk.getTelemetryDataView = vi.fn().mockReturnValue(frame([3, 2]));
      expect(sdk.getTelemetry().Speed.value).toEqual([3, 2]);

      mockSdk.getTelemetryDataView = vi.fn().mockReturnValue(frame([3]));
      expect(sdk.getTelemetry().Speed.value).toEqual([3]);
    });

    it('rebuilds cached arrays when a variable changes type', () => {
      const numbers = new ArrayBuffer(4);
      new Float32Array(numbers)[0] = 7;
      vi.mocked(mockSdk.getTelemetryData).mockReturnValue({
        Speed: TelemetryVar(4, numbers),
      } as unknown as TelemetryVarList);
      expect(sdk.getTelemetry().Speed.value).toEqual([7]);

      const booleans = new ArrayBuffer(1);
      new Int8Array(booleans)[0] = 1;
      vi.mocked(mockSdk.getTelemetryData).mockReturnValue({
        Speed: TelemetryVar(1, booleans),
      } as unknown as TelemetryVarList);
      expect(sdk.getTelemetry().Speed.value).toEqual([true]);

      const numbersAgain = new ArrayBuffer(4);
      new Float32Array(numbersAgain)[0] = 9;
      vi.mocked(mockSdk.getTelemetryData).mockReturnValue({
        Speed: TelemetryVar(4, numbersAgain),
      } as unknown as TelemetryVarList);
      expect(sdk.getTelemetry().Speed.value).toEqual([9]);
    });

    it('drops removed keys and reads added keys on a layout change', () => {
      const buffer = new ArrayBuffer(4);
      new Float32Array(buffer)[0] = 3;
      vi.mocked(mockSdk.getTelemetryData).mockReturnValue({
        Speed: TelemetryVar(4, buffer),
      } as unknown as TelemetryVarList);
      expect(sdk.getTelemetry().Speed.value).toEqual([3]);

      const gearBuffer = new ArrayBuffer(4);
      new Int32Array(gearBuffer)[0] = 3;
      vi.mocked(mockSdk.getTelemetryData).mockReturnValue({
        Gear: TelemetryVar(3, gearBuffer),
      } as unknown as TelemetryVarList);
      const next = sdk.getTelemetry();
      expect(next.Speed).toBeUndefined();
      expect(next.Gear.value).toEqual([3]);
    });

    it('handles a same-size layout change with a different element count', () => {
      const frame = (varType: number, values: number[]) => {
        const buffer = new ArrayBuffer(4);
        if (varType === 4) new Float32Array(buffer).set(values);
        else new Int32Array(buffer).set(values);
        return {
          Speed: TelemetryVar(varType, buffer),
        } as unknown as TelemetryVarList;
      };

      vi.mocked(mockSdk.getTelemetryData).mockReturnValue(frame(4, [1]));
      expect(sdk.getTelemetry().Speed.value).toEqual([1]);

      vi.mocked(mockSdk.getTelemetryData).mockReturnValue(frame(3, [2]));
      expect(sdk.getTelemetry().Speed.value).toEqual([2]);
    });

    it('clears cached telemetry on stop and reconnect', () => {
      const buffer = new ArrayBuffer(4);
      new Float32Array(buffer)[0] = 5;
      vi.mocked(mockSdk.getTelemetryData).mockReturnValue({
        Speed: TelemetryVar(4, buffer),
      } as unknown as TelemetryVarList);
      expect(sdk.getTelemetry().Speed.value).toEqual([5]);

      sdk.stopSDK();
      const nextBuffer = new ArrayBuffer(4);
      new Int32Array(nextBuffer)[0] = 6;
      vi.mocked(mockSdk.getTelemetryData).mockReturnValue({
        Gear: TelemetryVar(3, nextBuffer),
      } as unknown as TelemetryVarList);

      const telemetry = sdk.getTelemetry();
      expect(telemetry.Speed).toBeUndefined();
      expect(telemetry.Gear.value).toEqual([6]);
    });

    it('keeps the documented mutable-frame behaviour for retained arrays', () => {
      const buffer = new ArrayBuffer(4);
      const values = new Float32Array(buffer);
      values[0] = 1;
      const raw = {
        Speed: TelemetryVar(4, buffer),
      } as unknown as TelemetryVarList;
      vi.mocked(mockSdk.getTelemetryData).mockReturnValue(raw);

      const first = sdk.getTelemetry();
      const retained = first.Speed.value;
      values[0] = 2;
      const second = sdk.getTelemetry();

      expect(second).toBe(first);
      expect(second.Speed.value).toBe(retained);
      expect(retained).toEqual([2]);
    });
  });
});
