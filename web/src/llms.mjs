// What AI crawlers and agents read: robots.txt, llms.txt and the JSON-LD blocks. Every count, year and
// URL comes from the same ctx and SITE the pages use. Labels are this site's own wording, never CPT descriptors.
import { SITE } from './site.mjs';

export const LICENSE_URL = `${SITE.repo}/blob/main/LICENSE`;
export const HISTORY_CSV = '/data/inpatient-only-history.csv';
export const STAKE_CSV = '/data/revenue-at-stake.csv';
export const STAKE_XLSX = '/data/revenue-at-stake.xlsx';
const EXAMPLE_CODE = '27447';

export const robotsText = () =>
  `User-agent: *\nContent-Signal: search=yes, ai-input=yes, ai-train=yes\nAllow: /\n\nSitemap: ${SITE.url}/sitemap.xml\n`;

const dataYear = (ctx) => ctx.data.dosMax.slice(0, 4);
const creator = { '@type': 'Person', name: 'Dalton Haslam' };

export function llmsText(ctx) {
  const { data } = ctx;
  const abs = (path) => `${SITE.url}${path}`;
  const example = ctx.codes.includes(EXAMPLE_CODE) ? EXAMPLE_CODE : ctx.codes[0];
  const label = data.codes[example].label;
  const lines = [
    `# ${SITE.name}`,
    '',
    `> Medicare’s inpatient-only list, code by code and day by day: for any CPT or HCPCS code and date of service, whether CMS listed it as inpatient only (status indicator C), when it left or came back, and whether it is exempt from certain medical review. The lookup answers dates of service from ${data.dosMin} through ${data.dosMax}; the change history goes back to ${ctx.firstYear} (${ctx.codes.length} codes that have been on the list since then). Data as of ${data.built}.`,
    '',
    'Primary source: CMS’s OPPS Addendum B files (quarterly, plus each year’s final rule), status indicator C; Addendum E is used as a check.',
    `- [CMS Addendum B files](${ctx.quarterlyPage}): the source of every status on this site`,
    '',
    `How to cite: ${SITE.name}, ${SITE.author}, ${SITE.url}, data ${dataYear(ctx)}`,
    '',
    'Not billing, legal or medical advice. Not affiliated with or endorsed by CMS or the AMA. Plain-language procedure labels are this site’s own wording, not CPT descriptors. Check CMS’s own files before relying on an answer.',
    '',
    '## Pages',
    `- [Lookup](${abs('/')}): search a code or procedure and a date of service`,
    `- [History](${abs('/history/')}): what left the list, what came back, year by year`,
    `- [Phase-out](${abs('/phase-out/')}): the schedule for removing the list`,
    `- [Exemption](${abs('/exemption/')}): what the medical-review exemption covers`,
    ...(ctx.stake ? [`- [Revenue at stake](${abs('/revenue-at-stake/')}): what removal does to payment, a draft under coder review`] : []),
    `- [Methods](${abs('/methods/')}): sources, reconciliation and limits`,
    '',
    '## One page per code',
    `- Pattern: ${abs('/code/<cpt>/')}, one page for each code that has been on the list.`,
    `- [${example}: ${label}](${abs(`/code/${example}/`)}): worked example`,
    '',
    '## Body systems',
    ...data.groups.map(([id, name]) => `- [${name}](${abs(`/group/${id}/`)}): every code in the group with its status`),
    '',
    '## Data downloads',
    `- [inpatient-only-history.csv](${abs(HISTORY_CSV)}): every status change by code and date`,
    ...(ctx.stake ? [
      `- [revenue-at-stake.csv](${abs(STAKE_CSV)}): the Revenue at stake crosswalk, one row per code and family; the patient shares are national and assume the Part B deductible is already met`,
      ...(ctx.stake.xlsx ? [`- [revenue-at-stake.xlsx](${abs(STAKE_XLSX)}): the same crosswalk as a workbook`] : []),
    ] : []),
    '',
  ];
  return lines.join('\n');
}

/** JSON.stringify made safe inside a <script> element: no `<`, `&` or line-separator characters survive. */
export const jsonLdScript = (doc) => `<script type="application/ld+json">${JSON.stringify(doc)
  .replace(/</g, '\\u003c').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}</script>`;

export function homeLd(ctx, description) {
  const coverage = `${ctx.firstYear}/${dataYear(ctx)}`;
  const datasetDescription = `Change history of Medicare’s inpatient-only list, ${ctx.firstYear} through ${dataYear(ctx)}, for every CPT and HCPCS code that has been on it: when each code left or came back, and whether it is exempt from certain medical review. The site’s lookup answers dates of service from ${ctx.data.dosMin} through ${ctx.data.dosMax}. Built from CMS’s Addendum B files.`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', name: SITE.name, url: `${SITE.url}/`, description, creator },
      {
        '@type': 'Dataset', name: `${SITE.name}: Medicare inpatient-only list by date of service`, url: `${SITE.url}/`, description: datasetDescription, creator,
        isBasedOn: ctx.quarterlyPage, temporalCoverage: coverage, license: LICENSE_URL,
        distribution: [{ '@type': 'DataDownload', encodingFormat: 'text/csv', contentUrl: `${SITE.url}${HISTORY_CSV}` }],
      },
    ],
  };
}

export const codeLd = (ctx, path, name, description) => ({
  '@context': 'https://schema.org', '@type': 'WebPage', name, url: `${SITE.url}${path}`, description, creator, isBasedOn: ctx.quarterlyPage,
});
