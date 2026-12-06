const { checkPrerelease, versionParts, checkChannel, requestedChannel } = require('../scripts/prerelease-check');

describe('release channel cannot mistake prerelease identifiers for stable', () => {
  test.each(['5.0.0', '6.1.2', '5.0.0+build.9'])('clean version %s uses latest', version => {
    expect(checkPrerelease(version, null)).toBe('stable (latest)');
  });

  test.each(['5.1.0-next.0', '6.0.0-dev.7', '5.1.0-preview', '5.1.0-beta.0', '5.1.0-rc.3+build'])('%s cannot publish as stable without prerelease state', version => {
    expect(() => checkPrerelease(version, null)).toThrow(/requires .*pre.json/);
    expect(versionParts(version).prerelease).toBeDefined();
  });

  test('active next state matches its actual version', () => {
    expect(checkPrerelease('5.1.0-next.0', { mode: 'pre', tag: 'next' })).toBe('prerelease (next)');
    expect(checkPrerelease('5.1.0-next.2+ci.123', { mode: 'pre', tag: 'next' })).toBe('prerelease (next)');
  });

  test('explicit stable and beta commands cannot publish the opposite channel', () => {
    const pre = { mode: 'pre', tag: 'next' };
    expect(checkChannel('5.1.0', null, 'stable')).toBe('stable (latest)');
    expect(checkChannel('5.1.0-next.0', pre, 'next')).toBe('prerelease (next)');
    expect(() => checkChannel('5.1.0', null, 'next')).toThrow(/does not match/);
    expect(() => checkChannel('5.1.0-next.0', pre, 'stable')).toThrow(/does not match/);
    expect(() => checkChannel('5.1.0', null, 'unknown')).toThrow(/Unsupported/);
  });

  test('accepts only a single explicit channel flag', () => {
    expect(requestedChannel([])).toBeUndefined();
    expect(requestedChannel(['--channel=next'])).toBe('next');
    expect(requestedChannel(['--channel=stable'])).toBe('stable');
    expect(() => requestedChannel(['--channel=latest'])).toThrow(/Usage/);
    expect(() => requestedChannel(['--channel=next', '--channel=stable'])).toThrow(/Usage/);
  });

  test.each([
    ['5.0.0', { mode: 'pre', tag: 'next' }],
    ['5.1.0-next.0', { mode: 'exit', tag: 'next' }],
    ['5.1.0-next.0', { mode: 'pre', tag: 'latest' }],
    ['5.1.0-beta.0', { mode: 'pre', tag: 'next' }],
    ['5.1.0-next.0', {}],
    ['5.1.0-next.0', []]
  ])('mismatched state fails for %s / %j', (version, pre) => {
    expect(() => checkPrerelease(version, pre)).toThrow();
  });

  test.each(['5.0', 'v5.0.0', '05.0.0', '5.0.0-next.01', '5.0.0-', '5.0.0+', '5.0.0; echo unsafe', '5.0.0\n', '9007199254740992.0.0'])('invalid version %s fails before release work', version => {
    expect(() => checkPrerelease(version, null)).toThrow();
  });
});
