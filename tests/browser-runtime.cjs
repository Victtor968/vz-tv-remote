const { chromium, webkit, firefox } = require('playwright');
const { appendFileSync } = require('node:fs');
const { spawnSync } = require('node:child_process');

const browserName = process.env.AUDIT_BROWSER || 'chromium';
const BROWSER_BATCH = 12;
const BATCH_TIMEOUT_MS = 90000;

function runBrowserBatches(tests) {
  const totals = { passed: 0, failed: 0, blocked: 0 };
  for (let start = 0; start < tests.length; start += BROWSER_BATCH) {
    const end = Math.min(start + BROWSER_BATCH, tests.length);
    const result = spawnSync(process.execPath, process.argv.slice(1), {
      env: { ...process.env, AUDIT_TEST_RANGE: `${start}:${end}` },
      encoding: 'utf8', timeout: BATCH_TIMEOUT_MS, maxBuffer: 1024 * 1024
    });
    const output = result.stdout || '';
    if (output) process.stdout.write(output);
    if (result.stderr) process.stderr.write(result.stderr);
    const summary = output.match(/^TOTAL (\{[^\n]+\})\s*$/m);
    const counts = summary ? JSON.parse(summary[1]) : null;
    if (!counts || counts.passed + counts.failed + counts.blocked !== end - start ||
        (result.status !== 0 && !counts.failed && !counts.blocked)) {
      console.log('BATCH_BLOCKED', start, end, result.error?.code || result.signal || result.status);
      totals.blocked += end - start;
      continue;
    }
    for (const key of Object.keys(totals)) totals[key] += counts[key];
  }
  console.log(`${browserName.toUpperCase()}_TOTAL`, JSON.stringify(totals));
  process.exitCode = totals.failed || totals.blocked ? 1 : 0;
}

async function runBrowserTests(tests, setup) {
  const range = process.env.AUDIT_TEST_RANGE;
  if (!['chromium', 'webkit', 'firefox'].includes(browserName)) throw new Error('Unsupported AUDIT_BROWSER');
  if (browserName !== 'chromium' && !range) {
    runBrowserBatches(tests);
    return;
  }
  let selected = tests;
  if (range) {
    const match = /^(\d+):(\d+)$/.exec(range);
    if (!match) throw new Error('Invalid audit range');
    const start = Number(match[1]);
    const end = Number(match[2]);
    if (start >= end || end > tests.length) throw new Error('Audit range out of bounds');
    selected = tests.slice(start, end);
  }

  let browser;
  try {
    const browserType = { chromium, webkit, firefox }[browserName];
    const launchOptions = { headless: true, timeout: 10000 };
    if (browserName === 'chromium') {
      launchOptions.chromiumSandbox = true;
      launchOptions.args = ['--disable-background-networking', '--disable-sync'];
    }
    browser = await browserType.launch(launchOptions);
    console.log('BROWSER', browserName, browser.version());
    let passed = 0, failed = 0, blocked = 0;
    for (const test of selected) {
      let context;
      try {
        const fixture = await setup(browser);
        context = fixture.context;
        await test.fn(fixture.page);
        if (process.env.AUDIT_COVERAGE_OUTPUT) {
          let collected = 0;
          for (const page of context.pages()) {
            const coverage = await page.evaluate(() => globalThis.__coverage__ || null);
            if (coverage) {
              appendFileSync(process.env.AUDIT_COVERAGE_OUTPUT, JSON.stringify(coverage) + '\n');
              collected++;
            }
          }
          if (!collected) throw new Error('Instrumented coverage missing for scenario');
        }
        console.log('PASS', test.name);
        passed++;
      } catch (error) {
        const isAssertion = error.name === 'AssertionError';
        console.log(isAssertion ? 'FAIL' : 'BLOCKED', test.name,
          isAssertion ? String(error.message).split('\n')[0] : error.name);
        if (isAssertion) failed++;
        else blocked++;
      } finally {
        if (context) await context.close();
      }
    }
    console.log('TOTAL', JSON.stringify({ passed, failed, blocked }));
    process.exitCode = failed || blocked ? 1 : 0;
  } catch (error) {
    console.log('BROWSER_BLOCKED', error.name, String(error.message).split('\n')[0]);
    process.exitCode = 2;
  } finally {
    if (browser) await browser.close();
  }
}

module.exports = { browserName, runBrowserTests };
