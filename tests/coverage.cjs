const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createInstrumenter } = require('istanbul-lib-instrument');
const { createCoverageMap } = require('istanbul-lib-coverage');

const source = path.join(__dirname, '..', 'vz-tv-remote.js');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'vz-remote-coverage-'));
try {
  const instrumented = path.join(output, 'vz-tv-remote.js');
  const records = path.join(output, 'coverage.jsonl');
  const instrumenter = createInstrumenter({ compact: false, esModules: true });
  fs.writeFileSync(instrumented, instrumenter.instrumentSync(fs.readFileSync(source, 'utf8'), 'vz-tv-remote.js'));
  const env = { ...process.env, AUDIT_BROWSER: 'chromium', AUDIT_COVERAGE_OUTPUT: records };
  delete env.AUDIT_TEST_RANGE;
  for (const suite of ['vz-tv-remote.audit.cjs', 'vz-tv-remote.safety.cjs']) {
    const result = spawnSync(process.execPath, [path.join(__dirname, suite), instrumented], {
      env, stdio: 'inherit', timeout: 180000
    });
    if (result.status !== 0 || result.error) throw new Error(`Coverage suite failed: ${suite}`);
  }
  const coverage = createCoverageMap({});
  for (const record of fs.readFileSync(records, 'utf8').trim().split('\n')) coverage.merge(JSON.parse(record));
  const result = coverage.fileCoverageFor('vz-tv-remote.js');
  const summary = result.toSummary().toJSON();
  console.log('ISTANBUL_COVERAGE', JSON.stringify(summary));
  const data = result.toJSON();
  for (const [id, counts] of Object.entries(data.b)) {
    counts.forEach((count, index) => {
      if (!count) console.log('UNCOVERED_BRANCH', data.branchMap[id].loc.start.line, id, index);
    });
  }
} catch (error) {
  console.error('COVERAGE_BLOCKED', error.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(output, { recursive: true, force: true });
}
