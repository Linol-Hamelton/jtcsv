const { registryRequirements, verifyRegistryDependency } = require('../scripts/check-release-dependencies');

describe('first registry release must not depend on concurrent publication', () => {
  const core = { name: 'jtcsv', version: '6.0.0' };
  const engine = { name: 'jtcsv-exceljs', version: '4.4.0' };
  const adapter = { name: 'jtcsv-excel', version: '4.0.0', dependencies: { 'jtcsv-exceljs': '4.4.0' }, peerDependencies: { jtcsv: '^6.0.0' } };

  test('deduplicates exact internal prerequisite versions and ignores external peers', () => {
    expect(registryRequirements({ jtcsv: core, 'jtcsv-exceljs': engine, 'jtcsv-excel': adapter,
      'jtcsv-react': { name: 'jtcsv-react', peerDependencies: { jtcsv: '^6.0.0', react: '^18 || ^19' } }
    })).toEqual([
      { name: 'jtcsv', version: '6.0.0', requiredBy: ['jtcsv-excel', 'jtcsv-react'] },
      { name: 'jtcsv-exceljs', version: '4.4.0', requiredBy: ['jtcsv-excel'] }
    ]);
  });

  const valid = { name: engine.name, version: engine.version,
    repository: { url: 'git+https://github.com/Linol-Hamelton/jtcsv.git' }, dist: { integrity: 'sha512-value', tarball: 'https://registry.npmjs.org/tarball' } };
  test('requires actual exact published artifact metadata', () => {
    expect(() => verifyRegistryDependency(valid, engine)).not.toThrow();
    for (const metadata of [null, [], { ...valid, version: '4.4.0-jtcsv.1' }, { ...valid, dist: {} },
      { ...valid, repository: { url: 'https://example.test/other' } }, { ...valid, name: 'exceljs' }]) {
      expect(() => verifyRegistryDependency(metadata, engine)).toThrow();
    }
  });

  test('automated publication is explicitly manual and uses supported OIDC tooling', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const workflow = fs.readFileSync(path.resolve(__dirname, '../.github/workflows/release.yml'), 'utf8');
    expect(workflow).toContain('workflow_dispatch:');
    expect(workflow).toContain('default: false');
    expect(workflow).toContain('node-version: 24');
    expect(workflow).toContain("github.event_name == 'workflow_dispatch' && inputs.publish");
    for (const name of ['release:publish', 'release:publish:beta']) {
      const command = require('../package.json').scripts[name];
      expect(command.indexOf('npm run release:registry')).toBeLessThan(command.indexOf('changeset publish'));
      expect(command).toContain('npm run release:registry &&');
    }
  });
});
