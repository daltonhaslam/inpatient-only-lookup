// AI access: robots.txt, llms.txt and JSON-LD over the built docs/ tree.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE } from '../src/site.mjs';
import { robotsText, jsonLdScript } from '../src/llms.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const docs = join(repo, 'docs');
const read = (path) => readFileSync(join(docs, path), 'utf8');
const ldBlocks = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
const llms = read('llms.txt');
const links = [...llms.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => m[1]);

describe('robots.txt', () => {
  test('is exact', () => {
    assert.equal(read('robots.txt'), `User-agent: *\nContent-Signal: search=yes, ai-input=yes, ai-train=yes\nAllow: /\n\nSitemap: ${SITE.url}/sitemap.xml\n`);
    assert.equal(robotsText(), read('robots.txt'));
  });
});

describe('llms.txt', () => {
  test('llmstxt.org shape: title, summary, sections of link lines', () => {
    const lines = llms.split('\n');
    assert.equal(lines[0], `# ${SITE.name}`);
    assert.match(lines[2], /^> .{80,}/);
    const dosMin = read('index.html').match(/name="dos" data-dos min="([^"]+)"/)[1];
    assert.ok(lines[2].includes(`dates of service from ${dosMin} through `), 'summary names the lookup’s real minimum date');
    assert.ok(!lines[2].includes(`Covers`), 'no single blended range');
    assert.equal(lines.filter((l) => l.startsWith('# ')).length, 1);
    assert.ok(lines.some((l) => l.startsWith('## ')));
  });
  test('lists the pages, the code pattern with one example, the groups and the three downloads', () => {
    const stake = existsSync(join(docs, 'revenue-at-stake', 'index.html')) ? ['/revenue-at-stake/', '/data/revenue-at-stake.csv', '/data/revenue-at-stake.xlsx'] : [];
    for (const path of ['/', '/history/', '/phase-out/', '/exemption/', '/methods/', '/code/27447/', '/data/inpatient-only-history.csv', ...stake]) {
      assert.ok(links.includes(SITE.url + path), `missing ${path}`);
    }
    assert.ok(llms.includes(`${SITE.url}/code/<cpt>/`));
    const groups = read('sitemap.xml').match(/\/group\/[^<]+\//g);
    assert.ok(groups.length > 5);
    for (const g of groups) assert.ok(links.includes(SITE.url + g), `missing ${g}`);
    assert.equal(links.filter((l) => l.includes('/code/')).length, 1, 'one worked example only');
  });
  test('cites, disclaims and is not a count of programs', () => {
    assert.ok(llms.includes(`How to cite: ${SITE.name}, ${SITE.author}, ${SITE.url}, data `));
    assert.match(llms, /Not billing, legal or medical advice\. Not affiliated with or endorsed by CMS or the AMA/);
    assert.match(llms, /cms\.gov\/medicare\/payment\/prospective-payment-systems\/hospital-outpatient\/addendum-a-b-updates/);
    assert.doesNotMatch(llms, /\b(these|all) (three|two|four)\b/i);
  });
  test('every internal link resolves in the build', () => {
    for (const url of links.filter((l) => l.startsWith(SITE.url))) {
      const path = url.slice(SITE.url.length).replace(/<cpt>/, '27447');
      const full = join(docs, path);
      assert.ok(existsSync(path.endsWith('/') ? join(full, 'index.html') : full), `${url} does not resolve`);
    }
  });
  test('no CPT descriptor text', { skip: !existsSync(join(repo, 'data', 'raw')) && 'data/raw/ is absent' }, () => {
    const codes = [...read('sitemap.xml').matchAll(/\/code\/([^/]+)\//g)].map((m) => m[1]);
    const texts = llms.split('\n').filter((l) => l.trim()).map((text, i) => [`llms.txt:${i + 1}`, text]);
    for (const page of ['index.html', ...codes.map((c) => `code/${c}/index.html`)]) {
      for (const block of ldBlocks(read(page))) texts.push([`${page} json-ld`, JSON.stringify(block)]);
    }
    // pipeline/crosswalk/checks.py holds the rule (same as stake.test.mjs); it prints only where a copy is.
    const script = `import json, sys
sys.path.insert(0, sys.argv[1])
from crosswalk import checks
payload = json.load(sys.stdin)
known = checks._all_descriptors()
grams = checks.descriptor_grams(t for code in payload["codes"] for t in known.get(code, ()))
print(json.dumps(sorted({where for where, text in payload["texts"] if checks.copies_descriptor(text, grams)})))`;
    const hits = JSON.parse(execFileSync('python3', ['-I', '-c', script, join(repo, 'pipeline')], { input: JSON.stringify({ codes, texts }), encoding: 'utf8', maxBuffer: 1 << 26 }));
    assert.deepEqual(hits, []);
  });
});

describe('JSON-LD', () => {
  test('home: WebSite and a Dataset whose distribution is the history CSV', () => {
    const blocks = ldBlocks(read('index.html'));
    assert.equal(blocks.length, 1);
    const graph = blocks[0]['@graph'];
    assert.deepEqual(graph.map((n) => n['@type']), ['WebSite', 'Dataset']);
    const [site, data] = graph;
    assert.equal(site.creator.name, 'Dalton Haslam');
    assert.equal(data.distribution.length, 1);
    assert.equal(data.distribution[0].contentUrl, `${SITE.url}/data/inpatient-only-history.csv`);
    assert.match(data.isBasedOn, /^https:\/\/www\.cms\.gov\//);
    assert.match(data.temporalCoverage, /^\d{4}\/\d{4}$/);
    const [from, to] = data.temporalCoverage.split('/');
    assert.ok(data.description.includes(`${from} through ${to}`), 'description and temporalCoverage agree');
    const dosMin = read('index.html').match(/name="dos" data-dos min="([^"]+)"/)[1];
    assert.ok(data.description.includes(`dates of service from ${dosMin} through `), 'Dataset names the lookup minimum');
    assert.equal(data.license, `${SITE.repo}/blob/main/LICENSE`);
  });
  test('code pages: a WebPage (no Dataset) based on Addendum B; the script is one inline data block', () => {
    for (const code of ['27447', '27130']) {
      const html = read(`code/${code}/index.html`);
      const blocks = ldBlocks(html);
      assert.equal(blocks.length, 1);
      assert.equal(blocks[0]['@type'], 'WebPage');
      assert.equal(blocks[0].url, `${SITE.url}/code/${code}/`);
      assert.match(blocks[0].isBasedOn, /addendum-a-b-updates$/);
      assert.ok(!html.includes('"Dataset"'));
    }
  });
  test('escaping keeps hostile text valid JSON and out of the HTML', () => {
    const tag = jsonLdScript({ name: 'St. Mary\'s & "Ascension" Hôpital </script><b>' });
    const body = /^<script type="application\/ld\+json">([\s\S]*)<\/script>$/.exec(tag)[1];
    assert.ok(!body.includes('<') && !body.includes('&'));
    assert.equal(JSON.parse(body).name, 'St. Mary\'s & "Ascension" Hôpital </script><b>');
  });
});
