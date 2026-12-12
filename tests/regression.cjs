const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const fixtures = require('./fixtures.cjs');

const root = path.resolve(__dirname, '..');
const dir = path.join(root, 'dist/betterLD');
const item = '.betterld-reply-tree__item';
const row = n => `${item}[data-post-number="${n}"]`;
const card = n => `${row(n)} > .betterld-reply-tree__card`;
const toggle = n => `${row(n)} > .betterld-reply-tree__collapse`;
const back = '.betterld-floor-timeline__return';
const origin = 'https://linux.do';

function checkPackage() {
  const files = ['manifest.json', 'betterld.config.js', ...fs.readdirSync(path.join(root, 'src'), { recursive: true }).map(f => path.join('src', f))];
  for (const file of files) {
    const source = path.join(root, file);
    if (fs.statSync(source).isFile()) assert(fs.readFileSync(source).equals(fs.readFileSync(path.join(dir, file))), `请先 npm run package：${file}`);
  }
}

async function filter(page) {
  const rows = page.locator('.betterld-topic-row');
  await rows.first().waitFor();
  assert.equal(await rows.count(), 2);
  await page.locator('[data-betterld-settings-trigger]').first().click();
  await page.locator('#settings-search-input').waitFor();
  await page.locator('[data-add-rule="topicTitleRules"]').evaluate(el => el.click());
  await page.locator('[data-rule-list="topicTitleRules"] [data-rule-keyword]').evaluate(el => {
    el.value = 'Fixture 101';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.locator('#setting-topicFilterEnabled').evaluate(el => { if (!el.checked) el.click(); });
  await page.locator('#settings-close').click();
  const hidden = page.locator('.betterld-topic-row[data-topic-id="101"][data-filter-state="hidden"]');
  await hidden.waitFor({ state: 'attached' });
  assert.deepEqual(await hidden.evaluate(el => [el.hidden, getComputedStyle(el).display, el.offsetHeight]), [true, 'none', 0]);
  await rows.nth(1).waitFor();
  await page.reload();
  await hidden.waitFor({ state: 'attached' });
  await page.locator('[data-betterld-settings-trigger]').first().click();
  await page.locator('#setting-topicFilterEnabled:checked').evaluate(el => el.click());
  await page.locator('#settings-close').click();
  await rows.first().waitFor();
  assert.equal(await page.locator('.betterld-topic-row:visible').count(), 2);
}

async function roundtrip(page) {
  await page.locator(toggle(2)).click();
  await page.locator(card(3)).waitFor();
  await page.locator(`${card(2)} .betterld-reply-tree__number`).click();
  await page.locator(back).waitFor();
  await page.locator('.betterld-floor-timeline input[type=range][aria-valuetext$="#2"]').waitFor({ state: 'attached' });
  await page.locator(back).click();
  await page.locator(back).waitFor({ state: 'hidden' });
  await page.locator(card(3)).waitFor();
  assert.equal(await page.locator(toggle(2)).getAttribute('aria-expanded'), 'true');
}

async function large(page) {
  await page.locator(card(1001)).waitFor({ state: 'attached' });
  const floors = await page.locator(item).evaluateAll(es => es.map(e => Number(e.dataset.postNumber)).sort((a, b) => a - b));
  assert.deepEqual(floors, Array.from({ length: 1001 }, (_, i) => i + 1));
  for (const n of [2, 250, 500, 750, 1001, 500, 2, 1001, 2]) {
    await page.locator(card(n)).evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.waitForFunction(([selector, n]) => {
      const el = document.querySelector(selector);
      const rect = el.getBoundingClientRect();
      return rect.top < innerHeight && rect.bottom > 0 && el.querySelector('p')?.textContent === `Floor ${n}` && el.querySelector('img[width="50"]')?.naturalWidth === 1;
    }, [card(n), n]);
  }
}

async function deep(page) {
  for (let n = 2; n <= 20; n++) {
    await page.locator(card(n)).waitFor();
    if (!await page.locator(card(n + 1)).isVisible()) await page.locator(toggle(n)).click();
    await page.locator(card(n + 1)).waitFor();
    assert.equal(await page.locator(row(n + 1)).evaluate(el => el.parentElement.closest('li[data-post-number]').dataset.postNumber), String(n));
  }
  const details = page.locator(`${card(22)} details`);
  await details.locator('summary').click();
  const original = await details.elementHandle();
  for (let i = 0; i < 5; i++) {
    await page.locator(toggle(2)).click();
    await page.locator(card(21)).waitFor({ state: 'hidden' });
    await page.locator(toggle(2)).click();
    await page.locator(card(21)).waitFor();
  }
  assert(await details.evaluate((el, before) => el === before && el.open, original));
}

const cases = [
  ['R01', '/', fixtures.list, filter],
  ['R02', '/t/fixture/102', () => fixtures.topic(4, 2), roundtrip],
  ['R03', '/t/fixture/102', () => fixtures.topic(1001, 1), large],
  ['R04', '/t/fixture/102', () => fixtures.topic(60, 20), deep],
  ['R05', '/unavailable', () => '<!doctype html><title>Unavailable</title><p>403</p>']
];

async function run(context, [id, route, render, verify]) {
  const page = await context.newPage();
  const errors = [];
  const html = render();
  page.on('pageerror', e => errors.push(e.message));
  const unavailable = msg => id === 'R05' && msg.text().startsWith('[betterLD] navigation bridge unavailable Error: 当前页面未加载 Discourse 模块');
  page.on('console', msg => {
    if (msg.type() === 'error' && msg.text().includes('[betterLD]') && !unavailable(msg)) errors.push(msg.text().split('\n')[0]);
  });
  await page.route('**/*', request => {
    const req = request.request();
    if (req.url().startsWith('chrome-extension:')) return request.continue();
    if (req.isNavigationRequest() && req.url() === origin + route) {
      return request.fulfill({ status: id === 'R05' ? 403 : 200, contentType: 'text/html; charset=utf-8', body: html });
    }
    if (req.method() === 'GET' && req.url() === `${origin}/u/fixture102.json`) {
      return request.fulfill({ json: { user: { id: 102, username: 'fixture102', created_at: '2025-01-01T00:00:00Z', invited_by: null, groups: [] } } });
    }
    // 仅阻断外部壁纸，不把缩略图请求计为站内数据读取。
    if (req.method() !== 'GET' || !['picsum.photos', 'cdn.jsdelivr.net'].includes(new URL(req.url()).hostname)) {
      errors.push(`${req.method()} ${req.url()}`);
    }
    return request.abort();
  });
  try {
    if (id === 'R05') {
      await Promise.all([page.waitForEvent('console', { predicate: unavailable }), page.goto(origin + route)]);
    } else {
      await page.goto(origin + route);
      await verify(page);
    }
    assert.deepEqual([...new Set(errors)], []);
    console.log('PASS', id);
  } finally {
    await page.close();
  }
}

async function main() {
  checkPackage();
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`]
  });
  try {
    context.setDefaultTimeout(12000);
    await context.setOffline(true);
    for (const test of cases) {
      try { await run(context, test); }
      catch (error) { console.error('FAIL', test[0], error); process.exitCode = 1; }
    }
  } finally {
    await context.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
