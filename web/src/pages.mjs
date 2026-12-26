// Page templates. Build-time only: everything here becomes static HTML in docs/.
import { SITE, feedbackHref, CFR, MANUAL } from './site.mjs';
import { formatDate, monthYear, lookup, countsAt, periodIndex, stateAt, dayNumber, num, plural, scale, isScheduled, codeKind } from './engine.mjs';
import { homeLd, codeLd, jsonLdScript } from './llms.mjs';
import { esc, out, fr, cfr, verdict, eventList, codeRow, axis, axisYears, pct, scheduledNote, captionedScroller } from './views.mjs';

const NAV = [
  ['/', 'Lookup'],
  ['/history/', 'History'],
  ['/phase-out/', 'Phase-out'],
  ['/exemption/', 'Exemption'],
  ['/revenue-at-stake/', 'Revenue at stake'],
  ['/methods/', 'Methods'],
];

// Pages whose content follows the date of service; only these load the data file.
const LIVE = new Set(['home', 'code', 'group']);
const codeLink = (data, code) => `<a href="/code/${esc(code)}/" title="${esc(data.codes[code] ? data.codes[code].label : '')}">${esc(code)}</a>`;

export function layout(ctx, { path, title, description, page, body, jsonLd }) {
  const full = path === '/' ? `${SITE.name}: Medicare’s inpatient-only list by date of service` : `${title} | ${SITE.name}`;
  // Revenue at stake is linked only when the build has its crosswalk (ctx.stake).
  const nav = NAV.filter(([href]) => ctx.stake || href !== '/revenue-at-stake/').map(([href, text]) => {
    const inside = (href !== '/' && path.startsWith(href)) || (href === '/' && (path.startsWith('/code/') || path.startsWith('/group/')));
    const current = href === path ? ' aria-current="page"' : inside ? ' aria-current="true"' : '';
    return `<a href="${href}"${current}>${text}</a>`;
  }).join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(full)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${SITE.url}${path}">
<meta property="og:title" content="${esc(full)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${SITE.url}${path}">
<meta property="og:image" content="${SITE.url}/og.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
${ctx.assets.preload}${LIVE.has(page) ? `\n<link rel="preload" href="${ctx.assets.data}" as="fetch" crossorigin>` : ''}
<link rel="stylesheet" href="${ctx.assets.css}">
<script defer src="${ctx.assets.js}"></script>${page === 'stake' && ctx.assets.stakeJs ? `\n<script defer src="${ctx.assets.stakeJs}"></script>` : ''}
<script defer src="/_vercel/insights/script.js"></script>${jsonLd ? `\n${jsonLdScript(jsonLd)}` : ''}
</head>
<body data-page="${page}"${LIVE.has(page) ? ` data-ipo="${ctx.assets.data}" data-other="${ctx.assets.other}"` : ''}${page === 'stake' ? ` data-stake="${ctx.assets.stake}"` : ''}>
<a class="skip" href="#content">Skip to content</a>
<header class="top">
<a class="top__name" href="/">${SITE.name}</a>
<nav class="top__nav" aria-label="Site">${nav}</nav>
</header>
<main id="main">
<span id="content" tabindex="-1"></span>
${body}
</main>
<footer class="foot">
<p class="foot__warn"><strong>Not billing or legal advice.</strong> This site reports what CMS’s files and rules say about a code on a date. It does not decide whether a particular admission is payable: once a procedure is off the list, the two-midnight rule applies to it. Not affiliated with or endorsed by CMS or the AMA. Check CMS’s own files before you rely on an answer.</p>
<p>Plain-language procedure labels are this site’s own wording, not CPT descriptors. CPT codes are copyright American Medical Association. CPT is a registered trademark of the American Medical Association.</p>
<p>Data as of ${formatDate(ctx.data.built)}: ${esc(ctx.latestFile)}. <a href="/methods/">Methods and sources</a>.</p>
<p>Built by ${out(SITE.linkedin, esc(SITE.author))}, using Claude Code. See something wrong? ${out(feedbackHref(path), 'Send a correction')}. ${out(SITE.repo, 'Code and data on GitHub')}. Part of ${out(SITE.family, 'Paid &amp; Penalized')}.</p>
</footer>
</body>
</html>
`;
}

/** Shown while the chosen date is answered from a final rule and not yet from a quarterly file. */
function scheduledBanner(data, date) {
  const period = data.periods[periodIndex(data, date)];
  const on = isScheduled(period);
  return `<p class="note note--sched" data-scheduled${on ? '' : ' hidden'}>${on ? scheduledNote(period) : ''}</p>`;
}

/** Said beside the date field when a typed date is outside the range and the nearest date is shown instead. */
const rangeNote = '<p class="note note--sched" id="dos-note" data-dos-note hidden></p>';

/** The one status line a screen reader hears when the answers below change (they are not live regions themselves). */
const announcer = '<p class="sr" role="status" data-announce></p>';

/** The date-of-service control. The browser keeps it in step with the URL and other pages. */
export const dateControl = (data, date) => `<form class="dos" data-dos-form>
<label class="field field--dos"><span>Date of service</span><input type="date" name="dos" data-dos min="${data.dosMin}" max="${data.dosMax}" value="${date}" required></label>
<button type="button" class="quiet" data-today hidden>Today</button>
</form>
${rangeNote}
${scheduledBanner(data, date)}
${announcer}`;

// ---- home ---------------------------------------------------------------------------------

/** A visible slider over the whole lookup range, with a tick for each January 1. */
function scrubber(data, date) {
  const min = dayNumber(data.dosMin);
  const max = dayNumber(data.dosMax);
  const range = scale(data.dosMin, data.dosMax);
  const years = [];
  for (let year = Number(data.dosMin.slice(0, 4)); year <= Number(data.dosMax.slice(0, 4)); year += 1) {
    years.push(`<span style="left:${pct(range.share(`${year}-01-01`))}">${year}</span>`);
  }
  return `<div class="scrub">
<input class="scrub__range" data-range type="range" min="${min}" max="${max}" value="${dayNumber(date)}" aria-label="Date of service, ${formatDate(data.dosMin)} to ${formatDate(data.dosMax)}" aria-valuetext="${formatDate(date)}">
<div class="scrub__years" aria-hidden="true">${years.join('')}</div>
</div>`;
}

function wholeList(ctx, date) {
  const { data } = ctx;
  const index = periodIndex(data, date);
  const counts = countsAt(data, index);
  const groups = data.groups.map(([id, name], g) => {
    const codes = ctx.byGroup[g];
    const cells = codes.map((code) => `<i data-cell="${code}" class="cell cell--${stateAt(data.codes[code], index)}"></i>`).join('');
    return `<div class="sys">
<p class="sys__name"><a href="/group/${id}/">${esc(name)}</a></p>
<p class="sys__count"><span data-count="${g}">${counts.groups[g]}</span> of ${codes.length}</p>
<div class="cells" aria-hidden="true">${cells}</div>
</div>`;
  }).join('\n');
  return `<section class="whole" aria-labelledby="whole-h">
<h2 id="whole-h">The whole list on <span data-dos-text>${formatDate(date)}</span></h2>
<p class="whole__sum"><strong data-count="total">${num(counts.total)}</strong> codes are inpatient only on this date, out of ${num(ctx.codes.length)} that have been on the list at some point since ${ctx.firstYear}. Each square is one code: filled is on the list, hollow is off it, a dot is a code not in use. Move the date to see the list shrink in 2021, refill in 2022 and shrink again from 2026.</p>
${scrubber(data, date)}
<p class="cellkey" aria-hidden="true"><span><i class="cell cell--ipo"></i>On the list</span><span><i class="cell cell--off"></i>Off the list</span><span><i class="cell cell--gone"></i>Not in the files</span></p>
<div class="systems" data-cells>
${groups}
</div>
<p class="cellhint" data-cell-hint aria-hidden="true">Point at a square to see its code.</p>
</section>`;
}

export function home(ctx) {
  const { data } = ctx;
  const date = ctx.today;
  const newest = ctx.phases[ctx.phases.length - 1];
  const body = `<section class="ask" aria-labelledby="ask-h">
<h1 id="ask-h">Was it inpatient only on that date?</h1>
<p class="ask__sub">Medicare’s inpatient-only list, code by code and day by day: every date of service from ${formatDate(data.dosMin)} through ${formatDate(data.dosMax)}, with what left the list, what came back, and what is still exempt from medical review.</p>
<form class="ask__form" role="search" action="/" method="get" data-ask>
<label class="field field--q"><span>Code or procedure</span><input type="search" name="q" data-q autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" placeholder="27447 or hip replacement"></label>
<label class="field field--dos"><span>Date of service</span><input type="date" name="dos" data-dos min="${data.dosMin}" max="${data.dosMax}" value="${date}" required></label>
<button type="button" class="quiet" data-today hidden>Today</button>
<button type="submit" data-submit hidden>Look up</button>
</form>
${rangeNote}
${scheduledBanner(data, date)}
<p class="ask__try">Try <a href="/?q=27447">27447</a>, <a href="/?q=hip+replacement">hip replacement</a>, <a href="/?q=lumbar+fusion">lumbar fusion</a>, <a href="/?q=hysterectomy">hysterectomy</a> or <a href="/?q=CABG">CABG</a>. Have a list? <a href="#several-h">Check several codes at once</a>.</p>
<noscript><p class="note">Search needs JavaScript. Without it, every code still has its own page: start from a body system below.</p></noscript>
<div class="results" data-results></div>
${announcer}
</section>

${wholeList(ctx, date)}

<section class="several" aria-labelledby="several-h">
<h2 id="several-h">Check several codes at once</h2>
<p>Paste codes in any form: a column from a spreadsheet, a case list, a sentence. Each is checked for the date of service chosen above, <span data-dos-text>${formatDate(date)}</span>.</p>
<form data-bulk>
<label class="field field--bulk"><span>Codes</span><textarea name="codes" rows="3" data-bulk-input spellcheck="false" placeholder="27130, 27447, 22630, 63047"></textarea></label>
<button type="submit">Check these codes</button>
</form>
<div data-bulk-out></div>
</section>

<section class="status" aria-labelledby="status-h">
<h2 id="status-h">The list is being phased out</h2>
<div class="status__grid">
<p><strong>${num(newest.removed)} codes ${newest.past ? 'left' : 'leave'} on ${formatDate(newest.date)}.</strong> They follow the ${num(ctx.phases[0].removed)} that left in ${ctx.phases[0].year}. CMS expects to remove the rest for ${ctx.nextYear}, and the regulation says the list is gone by January 1, 2029. <a href="/phase-out/">The schedule</a></p>
<p><strong><span data-count="exempt">${num(ctx.exemptNow)}</span> codes are exempt from certain medical review on <span data-dos-text>${formatDate(date)}</span>.</strong> A procedure removed in 2021 or later keeps its exemption until CMS ends it, code by code. None has ended. <a href="/exemption/">What the exemption covers</a></p>
<p><strong>This has happened before.</strong> CMS removed 298 codes in 2021 and put 293 of them back in 2022. A code’s status depends on the date. <a href="/history/">Year by year</a></p>
${ctx.stake ? `<p><strong>What removal does to payment.</strong> ${ctx.stakeSummary} For those, the national outpatient payment next to the inpatient MS-DRG family. A draft under coder review. <a href="/revenue-at-stake/">Revenue at stake</a> · <a href="/revenue-at-stake/help-review/">help review it</a></p>` : ''}
</div>
<p class="status__after">The date of service will still matter after the list ends. Audits and appeals turn on what was true that day, and on whether a code’s exemption was still running.</p>
</section>`;
  const description = 'Look up any CPT or HCPCS code and a date of service: was it on Medicare’s inpatient-only list, when did it leave, did it come back, and is it exempt from medical review? Built from CMS’s Addendum B files, 2020 to 2027.';
  return layout(ctx, { path: '/', page: 'home', title: SITE.name, body, description, jsonLd: homeLd(ctx, description) });
}

// ---- one code -----------------------------------------------------------------------------

export function codePage(ctx, code) {
  const { data } = ctx;
  const record = data.codes[code];
  const date = ctx.today;
  const [family, groupIndex] = data.families[record.family];
  const [groupId, groupName] = data.groups[groupIndex];
  const siblings = ctx.byFamily[record.family].filter((other) => other !== code);
  const result = lookup(data, code, date);
  const body = `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Lookup</a> <span aria-hidden="true">/</span> <a href="/group/${groupId}/">${esc(groupName)}</a> <span aria-hidden="true">/</span> <span>${esc(family)}</span></nav>
${dateControl(data, date)}
<div data-verdict-host="${code}" data-title="h1" data-heading="h2">
${verdict(data, code, date, ctx.today, null, { title: 'h1', heading: 'h2' })}
</div>
<section class="block" aria-labelledby="hist-h">
<h2 id="hist-h">History of ${code}</h2>
<div data-events-host="${code}">${eventList(data, code, date, ctx.today)}</div>
<p class="note">Dates before 2020 come from each year’s final rule, so a change is dated January 1 of its year. From 2020 on, changes are dated to the quarter CMS’s Addendum B first shows them.</p>
</section>
${ctx.stakeBlock ? ctx.stakeBlock(code) : ''}
${siblings.length ? `<section class="block" aria-labelledby="sib-h">
<h2 id="sib-h">Related codes: ${esc(family)}</h2>
<ul class="rows" data-rows>${siblings.map((other) => codeRow(data, other, date)).join('')}</ul>
</section>` : ''}
<section class="block" aria-labelledby="chk-h">
<h2 id="chk-h">Check it against CMS</h2>
<p>“${esc(record.label)}” is this site’s plain-language label, written to help you find the code. It is not the CPT descriptor and may leave out detail that matters for coding. For the official descriptor and status indicator, open ${out(ctx.quarterlyPage, 'CMS’s Addendum B')} for the quarter of the date of service and find ${code}. Status indicator C means inpatient only.</p>
</section>`;
  const state = { ipo: 'Inpatient only', off: 'Not inpatient only', gone: 'Not in Medicare’s files' }[result.state];
  const path = `/code/${code}/`;
  const title = `${code}: ${record.label}`;
  const description = `Is ${code} (${record.label}) on Medicare’s inpatient-only list? ${state} as of ${formatDate(date)}. Status by date of service since 2020, removal history and medical-review exemption, with sources.`;
  return layout(ctx, { path, page: 'code', body, title, description, jsonLd: codeLd(ctx, path, title, description) });
}

// ---- one body system ----------------------------------------------------------------------

export function groupPage(ctx, g) {
  const { data } = ctx;
  const [id, name] = data.groups[g];
  const date = ctx.today;
  const counts = countsAt(data, periodIndex(data, date));
  const families = ctx.familiesByGroup[g].map((f) => `<section class="fam" aria-labelledby="fam-${f}">
<h2 id="fam-${f}">${esc(data.families[f][0])}</h2>
<ul class="rows" data-rows>${ctx.byFamily[f].map((code) => codeRow(data, code, date)).join('')}</ul>
</section>`).join('\n');
  const others = data.groups.map(([otherId, otherName], i) => (i === g ? '' : `<a href="/group/${otherId}/">${esc(otherName)}</a>`)).filter(Boolean).join('');
  const body = `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Lookup</a> <span aria-hidden="true">/</span> <span>${esc(name)}</span></nav>
<h1>${esc(name)}</h1>
${dateControl(data, date)}
<p class="lede"><strong data-count="${g}">${counts.groups[g]}</strong> of ${ctx.byGroup[g].length} codes are inpatient only on <span data-dos-text>${formatDate(date)}</span>. The groups and procedure names are this site’s own; CMS’s files list codes only.</p>
${families}
<nav class="others" aria-label="Other body systems"><h2>Other body systems</h2><p>${others}</p></nav>`;
  return layout(ctx, {
    path: `/group/${id}/`, page: 'group', title: `${name}: inpatient-only codes`, body,
    description: `${name}: the ${ctx.byGroup[g].length} codes that have been on Medicare’s inpatient-only list since ${ctx.firstYear}, with each code’s status by date of service.`,
  });
}

// ---- history ------------------------------------------------------------------------------

/** Codes CMS's text says are being deleted while its file still lists them for a phase's year (rules.json notes).
 *  Empty once a January file drops them. */
const deletedStaying = (ctx, phase) => ctx.notes.filter((note) => note.from === phase.date)
  .flatMap((note) => note.codes.filter((code) => phase.staying.includes(code)).map((code) => ({ code, cite: note.cite })));

/** " CMS's file keeps N codes on the list for YEAR.", with the ones CMS says are being deleted. */
function stayingNote(ctx, phase) {
  const kept = ` CMS’s file keeps ${num(phase.start)} codes on the list for ${phase.year}.`;
  const doubted = deletedStaying(ctx, phase);
  if (!doubted.length) return kept;
  const wait = ctx.scheduled === String(phase.year) ? ` CMS’s January ${phase.year} file should settle it.` : '';
  const cites = [...new Set(doubted.map((d) => d.cite))].map(fr).join('; ');
  return `${kept} That includes ${num(doubted.length)} (${doubted.map((d) => codeLink(ctx.data, d.code)).join(', ')}) that CMS says in the same rule are being deleted and will not be effective in ${phase.year} (${cites}).${wait}`;
}

const YEAR_NOTES = {
  2018: () => `Total knee replacement (27447) and five other procedures came off the list, and one was added (${fr('82 FR 52526')}). CMS barred recovery auditors from patient-status review of knee replacement for two years (${fr('82 FR 52362')}).`,
  2019: () => `Four codes came off: 31241, 0266T and two anesthesia codes, 01402 and 00670 (${fr('83 FR 58999')}; ${fr('83 FR 59000')}; ${fr('83 FR 59001')}; ${fr('83 FR 59002')}).`,
  2020: () => `Total hip replacement (27130), six spine procedures and anesthesia codes came off (${fr('84 FR 61355')}; ${fr('84 FR 61357')}; ${fr('84 FR 61358')}). The rule’s table lists twelve codes; one of them, 00670, had already come off for 2019. CMS created a two-year exemption from certain medical review for procedures removed from 2020 on (${fr('84 FR 61365')}).`,
  2021: () => `CMS decided to eliminate the list over three years and removed the first 298 codes: 266 musculoskeletal services, 16 recommended by its advisory panel, and related anesthesia codes (${fr('85 FR 86093')}). It made the medical-review exemption indefinite for anything removed in 2021 or later (${fr('85 FR 86119')}).`,
  2022: () => `CMS halted the elimination and put back the codes it had removed, except lumbar fusion 22630, shoulder replacement 23472, ankle replacement 27702 and two anesthesia codes (${fr('86 FR 63711')}). It classified one more code, 0643T, as inpatient only (${fr('86 FR 63710')}) and wrote removal criteria into the regulation (${fr('86 FR 63993')}). It also meant to cut the exemption back to two years, but left the indefinite paragraph in the regulation (${fr('90 FR 53829')}).`,
  2023: () => `Eleven codes came off: the eight facial-bone procedures CMS had proposed, plus 21255, 22632 and 47550 (${fr('87 FR 72009')}). In CMS’s files, ten of the eleven had come off in 2021 and gone back on in 2022; CMS says as much for the facial-bone codes (${fr('90 FR 53782')}) and for 22632 (${fr('87 FR 72006')}). Eight new codes were added (${fr('87 FR 72006')}). CMS said it was not considering eliminating the list at that time (${fr('87 FR 72008')}).`,
  2024: () => `Nothing came off. Nine new codes were added and 0646T was moved onto the list (${fr('88 FR 81861')}).`,
  2025: () => `One code came off, 22848, and three new codes were confirmed on the list (${fr('89 FR 94274')}).`,
  2026: () => `CMS restarted the elimination, this time with an end date in the regulation: the list is to be “eliminated in its entirety by January 1, 2029” (${fr('90 FR 54086')}). The first 285 codes came off, mostly musculoskeletal (${fr('90 FR 53788')}). The removal criteria were deleted (${fr('90 FR 53789')}), and the indefinite exemption was restated in 42 CFR 412.3(d)(2) (${fr('90 FR 54082')}).`,
  2027: (ctx) => `The second phase: 637 codes come off on January 1, 2027. They are selected, less complex services from the auditory, digestive, endocrine, female genital, hemic and lymphatic, integumentary, male genital, maternity, mediastinum and diaphragm, respiratory and urinary families (${fr('91 FR 70571')}; ${fr('91 FR 70574')}). The Federal Register does not print the list; CMS posted it as a file.${stayingNote(ctx, ctx.phases.find((phase) => phase.year === 2027))}`,
};

function sizeChart(ctx) {
  const { data } = ctx;
  const max = Math.max(...ctx.sizes.map((s) => s.count));
  const x = (iso) => axis.share(iso);
  const open = `${ctx.nextYear}-01-01`;
  const height = (count) => `${((count / max) * 100).toFixed(2)}%`;
  const bars = ctx.sizes.map((s, i) => {
    const end = i + 1 < ctx.sizes.length ? ctx.sizes[i + 1].date : open;
    const title = `${s.basis === 'q' ? monthYear(s.date) : s.date.slice(0, 4)}: ${num(s.count)} codes`;
    return `<span class="bar${s.basis === 'f' ? ' bar--sched' : ''}" style="left:${pct(x(s.date))};width:${pct(x(end) - x(s.date))};height:${height(s.count)}" title="${title}"></span>`;
  }).join('');
  // Label the first bar and every January that moved the list by more than 100 codes.
  const turns = ctx.sizes.filter((s, i) => i === 0 || (s.date.endsWith('-01-01') && Math.abs(s.count - ctx.sizes[i - 1].count) > 100));
  const labels = turns.map((s) => `<span class="chart__val" style="left:${pct(x(s.date))};bottom:${height(s.count)}">${num(s.count)}</span>`).join('');
  const spoken = turns.map((s) => `${num(s.count)} in ${s.date.slice(0, 4)}`).join(', ');
  const scheduled = ctx.scheduled ? ` Hatched: scheduled for ${ctx.scheduled}.` : '';
  const rows = ctx.ledger.map((y) => `<tr><th scope="row">${y.year}</th><td>${num(y.start)}</td><td>${num(y.end)}</td></tr>`).join('');
  return `<figure class="chart">
<figcaption>Codes on the inpatient-only list, ${monthYear(data.periods[0].d)} to the regulation’s end date <span class="chart__key">${scheduled} Dashed: ${ctx.nextYear}, not yet decided.</span></figcaption>
<div class="chart__plot" role="img" aria-label="Bar chart of the number of codes on the list over time: ${spoken}, and none by January 2029.">${bars}${labels}<span class="chart__open" style="left:${pct(x(open))};width:${pct(1 - x(open))}"><span>${ctx.nextYear}: CMS expects to remove the rest</span></span></div>
<div class="tl__axis" aria-hidden="true">${axisYears('tl__year')}</div>
<details class="chart__table"><summary>The same numbers as a table</summary>
<table><caption class="sr">Codes on the inpatient-only list on January 1 and December 31 of each year</caption><thead><tr><th scope="col">Year</th><th scope="col">On January 1</th><th scope="col">On December 31</th></tr></thead><tbody>${rows}</tbody></table></details>
</figure>`;
}

function codeList(data, title, codes) {
  if (!codes.length) return '';
  return `<details class="codes"><summary>${title} (${num(codes.length)})</summary><p class="codes__list">${codes.map((code) => codeLink(data, code)).join(' ')}</p></details>`;
}

export function history(ctx) {
  const { data } = ctx;
  const years = ctx.ledger.filter((y) => y.year >= 2018).reverse().map((y) => {
    const change = y.january;
    const returned = change.added.filter((code) => ctx.returnedOn[`${y.year}-01-01`].has(code));
    const added = change.added.filter((code) => !ctx.returnedOn[`${y.year}-01-01`].has(code));
    const during = (kinds) => y.midyear.flatMap((m) => kinds.flatMap((kind) => m[kind]));
    const midReturned = y.midyear.flatMap((m) => m.added.filter((code) => ctx.returnedOn[m.date] && ctx.returnedOn[m.date].has(code)));
    const mid = during(['new', 'added']).filter((code) => !midReturned.includes(code));
    const midOff = during(['removed', 'retired']);
    const facts = [
      ['On the list January 1', num(y.start)],
      ['Removed', num(change.removed.length)],
      ['Returned', num(returned.length)],
      ['New or added codes', num(change.new.length + added.length)],
      ['Codes retired', num(change.retired.length)],
      ['Added during the year', num(mid.length)],
      ...(midReturned.length ? [['Returned during the year', num(midReturned.length)]] : []),
      ...(midOff.length ? [['Removed or retired during the year', num(midOff.length)]] : []),
    ].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
    const rule = data.rules[y.year];
    const file = String(y.year) === ctx.scheduled ? ' Scheduled: from the final rule, until CMS posts the January file.' : '';
    return `<section class="year" id="y${y.year}" aria-labelledby="yh${y.year}">
<h2 id="yh${y.year}">${y.year}</h2>
<p>${YEAR_NOTES[y.year](ctx)}${file}</p>
<dl class="ledger">${facts}</dl>
${codeList(data, 'Removed', change.removed)}${codeList(data, 'Returned to the list', returned)}${codeList(data, 'New or added', [...change.new, ...added])}${codeList(data, 'Retired while on the list', change.retired)}${codeList(data, 'Added during the year', mid)}${codeList(data, 'Returned during the year', midReturned)}${codeList(data, 'Removed or retired during the year', midOff)}
<p class="year__src">${esc(rule.name)} (${esc(ctx.ruleIds[y.year])}), ${fr(rule.fr)}${y.year < 2020 ? '. Before 2020 this site has one file a year, so mid-year changes are not shown.' : '.'}</p>
</section>`;
  }).join('\n');

  const checks = ctx.reconciliation.map((row) => `<tr><th scope="row">${row.year}</th><td>${esc(row.what)}</td><td>${num(row.cms)}</td><td>${num(row.computed)}</td><td>${row.cite ? fr(row.cite) : '—'}</td><td>${row.note ? esc(row.note) : 'Match'}</td></tr>`).join('');

  const body = `<h1>The list, year by year</h1>
<p class="lede">CMS has tried to end the inpatient-only list twice. The first attempt lasted one year. A code removed in 2021 may have been inpatient only again in 2022 and gone again in 2026, which is why the date of service matters.</p>
${sizeChart(ctx)}
<section class="block" aria-labelledby="next-h">
<h2 id="next-h">${ctx.nextYear} and the end of the list</h2>
<p>CMS expects to remove everything left for ${ctx.nextYear}, in next year’s rule: the neurological and cardiovascular families and solid organ, intestinal and islet cell transplants (${fr('91 FR 70571')}). The regulation says the list is “eliminated in its entirety by January 1, 2029” (${cfr('419.22', '42 CFR 419.22(n)')}; ${fr('90 FR 54086')}). <a href="/phase-out/">The schedule, and what remains</a>.</p>
</section>
${years}
<section class="block" aria-labelledby="rec-h">
<h2 id="rec-h">Do these counts match CMS’s?</h2>
<p>Every count on this site is computed from status indicator C in CMS’s Addendum B files. Where a final rule states a number, the two are compared here. <a href="/methods/">How the comparison works</a>.</p>
${captionedScroller('rec-cap', 'Counts stated in CMS’s rules against counts computed from CMS’s files', 'class="check"', `<thead><tr><th scope="col">Year</th><th scope="col">What CMS counted</th><th scope="col">CMS says</th><th scope="col">Files show</th><th scope="col">Source</th><th scope="col">Result</th></tr></thead>
<tbody>${checks}</tbody>`)}
</section>`;
  return layout(ctx, {
    path: '/history/', page: 'history', title: 'The inpatient-only list, year by year', body,
    description: 'Every change to Medicare’s inpatient-only list since 2018: the 298 codes removed in 2021, the 293 returned in 2022, 285 removed in 2026 and 637 in 2027, reconciled against CMS’s own counts.',
  });
}

// ---- phase-out ----------------------------------------------------------------------------

function byGroupTable(ctx, codes, caption) {
  const { data } = ctx;
  const set = new Set(codes);
  const rows = data.groups.map(([id, name], g) => {
    const mine = ctx.byGroup[g].filter((code) => set.has(code));
    if (!mine.length) return '';
    return `<details class="codes"><summary>${esc(name)} (${num(mine.length)})</summary><p class="codes__list">${mine.map((code) => codeLink(data, code)).join(' ')}</p><p class="codes__more"><a href="/group/${id}/">All ${esc(name.toLowerCase())} codes</a></p></details>`;
  }).join('');
  return `<p class="note">${caption}</p>${rows}`;
}

// What each finished or scheduled phase removed, by the year it takes effect.
const PHASE_NOTES = {
  2026: () => `Mostly musculoskeletal: joint replacement, spine, fracture repair and amputation, with their anesthesia codes (${fr('90 FR 53788')}). <a href="/history/#y2026">The codes</a>`,
  2027: () => `Selected, less complex services from the auditory, digestive, endocrine, female genital, hemic and lymphatic, integumentary, male genital, maternity, mediastinum and diaphragm, respiratory and urinary families (${fr('91 FR 70571')}; ${fr('91 FR 70574')}).`,
};

export function phaseOut(ctx) {
  const newest = ctx.phases[ctx.phases.length - 1];
  const body = `<h1>The phase-out schedule</h1>
<p class="lede">Since January 1, 2026 the regulation has required CMS to eliminate the inpatient-only list “through a 3-year transition, with the list eliminated in its entirety by January 1, 2029” (${cfr('419.22', '42 CFR 419.22(n)')}; ${fr('90 FR 54086')}).</p>
<ol class="phases">
${ctx.phases.map((phase) => `<li class="phase${phase.past ? ' phase--done' : ''}"><p class="phase__when">${formatDate(phase.date)}</p><h2>${num(phase.removed)} codes removed</h2><p>${PHASE_NOTES[phase.year]()}${phase === ctx.phases[ctx.phases.length - 1] ? stayingNote(ctx, phase) : ''}</p></li>`).join('\n')}
<li class="phase phase--open"><p class="phase__when">January 1, ${ctx.nextYear}, not yet final</p><h2>CMS expects to remove the rest</h2><p>“We expect that these remaining clinical families and services would be removed from the IPO list for CY 2028, during the third and final phase”: neurological, cardiovascular, and solid organ, intestinal and islet cell transplants (${fr('91 FR 70571')}). That needs next year’s rule. Until CMS finalizes it, this site does not answer for dates in ${ctx.nextYear}.</p></li>
<li class="phase phase--end"><p class="phase__when">By January 1, 2029</p><h2>The list is gone</h2><p>The regulation’s outside date. The CY 2026 rule’s preamble printed January 1, 2028 in one place; CMS corrected it to 2029 (${fr('91 FR 8384')}).</p></li>
</ol>

<section class="block" aria-labelledby="leave-h">
<h2 id="leave-h">${newest.past ? 'Left' : 'Leaving'} on ${formatDate(newest.date)}</h2>
${byGroupTable(ctx, newest.codes, `The ${num(newest.removed)} codes, in this site’s body-system groups. CMS’s own list is the file “Final Procedures Removed from the IPO List for CY 2027” (${fr('91 FR 70574')}).`)}
</section>
<section class="block" aria-labelledby="stay-h">
<h2 id="stay-h">Still on the list on ${formatDate(newest.date)}</h2>
${byGroupTable(ctx, newest.staying, `The ${num(newest.start)} codes with status indicator C in the ${esc(newest.file)}.${deletedStaying(ctx, newest).length ? ' That includes the codes CMS says are being deleted (see the schedule above).' : ''}`)}
</section>

<section class="block" aria-labelledby="means-h">
<h2 id="means-h">What changes when a code leaves</h2>
<ul class="plain">
<li><strong>Either setting can be paid.</strong> “Removal of procedures from the IPO list allows for payment of the procedure in either the inpatient setting or the outpatient setting” (${fr('90 FR 53786')}). Removal does not require the service to be done outpatient (${fr('90 FR 53784')}).</li>
<li><strong>The two-midnight rule decides whether Part A pays for the admission.</strong> While a surgical procedure is on the list, an inpatient admission for it is generally appropriate whatever the expected stay. Once it is off, an admission is generally appropriate when the physician expects a stay crossing two midnights. A shorter expected stay may still qualify, case by case, on the physician’s judgment supported by the medical record (${cfr('412.3', '42 CFR 412.3(d)(1) to (3)')}; ${fr('84 FR 61363')}).</li>
<li><strong>Some medical review is limited.</strong> Procedures removed in 2021 or later are exempt from site-of-service denials and recovery-auditor patient-status review until CMS ends the exemption for that procedure. <a href="/exemption/">The exemption</a></li>
<li><strong>The three-day stay for nursing-facility coverage is unchanged.</strong> “A prior 3-day inpatient hospital stay remains a statutory requirement for SNF coverage” (${fr('90 FR 53786')}).</li>
<li><strong>Many removed codes also became payable in surgery centers.</strong> CMS added 271 of the 2026 removals to the ambulatory surgical center list (${fr('90 FR 53450')}), and 618 codes for 2027 that were removed from the list or recommended by interested parties (${fr('91 FR 70286')}). This site does not track the surgery-center list.</li>
<li><strong>Medicare Advantage.</strong> CMS says Medicare Advantage plans must follow the two-midnight rule and “may not treat removal from the IPO list as requiring those procedures to be performed in the outpatient setting” (${fr('91 FR 70572')}). Plans’ own review practices are outside this site.</li>
</ul>
</section>

<section class="block" aria-labelledby="after-h">
<h2 id="after-h">Why the date of service still matters after the list ends</h2>
<p>A claim is judged by the rules in force on its date of service, so an audit or appeal years from now still needs to know whether a procedure was inpatient only that day. And the medical-review exemption outlives the list: each removed procedure keeps it until CMS ends it for that procedure, which CMS has not done for any (${fr('90 FR 53832')}; ${fr('91 FR 70573')}).</p>
</section>`;
  return layout(ctx, {
    path: '/phase-out/', page: 'phase-out', title: 'The inpatient-only list phase-out schedule', body,
    description: 'Medicare’s inpatient-only list ends by January 1, 2029. What left in 2026, the 637 codes removed January 1, 2027, what remains, and what changes when a code leaves.',
  });
}

// ---- exemption ----------------------------------------------------------------------------

export function exemption(ctx) {
  const { data } = ctx;
  const cohorts = ctx.exemptCohorts.map((c) => `<details class="codes"><summary>Removed ${formatDate(c.from)}: ${plural(c.codes.length, 'code')}, ${c.status}</summary><p class="codes__list">${c.codes.map((code) => codeLink(data, code)).join(' ')}</p></details>`).join('');
  const body = `<h1>The medical-review exemption</h1>
<p class="lede">When a procedure comes off the inpatient-only list, the two-midnight rule starts to apply to it. To give hospitals time to adjust, CMS exempts claims for the procedure from some kinds of review. For anything removed in 2021 or later, that exemption has no end date yet.</p>

<section class="block" aria-labelledby="reg-h">
<h2 id="reg-h">The regulation</h2>
<blockquote><p>Claims for services and procedures removed from the inpatient only list under § 419.22 of this chapter on or after January 1, 2021 are exempt from certain medical review activities until the Secretary determines that the service or procedure is more commonly performed in the outpatient setting than the inpatient setting.</p><footer>${cfr('412.3', '42 CFR 412.3(d)(2)')}, as revised at ${fr('90 FR 54082')}</footer></blockquote>
</section>

<section class="block" aria-labelledby="what-h">
<h2 id="what-h">What is exempt</h2>
<p>CMS names three things (${fr('85 FR 86119')}; restated at ${fr('90 FR 53832')} and ${fr('91 FR 70573')}):</p>
<ul class="plain">
<li>site-of-service claim denials under Medicare Part A;</li>
<li>referrals from the first-line review contractor (the MAC; before September 2025, the BFCC-QIO) to recovery auditors (RACs) for noncompliance with the two-midnight rule;</li>
<li>recovery-auditor reviews of “patient status”, meaning site of service.</li>
</ul>
<p>Review contractors may still look at these claims to educate providers, “but claims identified as noncompliant are not denied with respect to the site-of-service under Medicare Part A” (${fr('91 FR 70573')}). Short-stay reviews moved from the quality improvement organizations (BFCC-QIOs) to the Medicare administrative contractors on September 1, 2025 (${fr('90 FR 53829')}).</p>
</section>

<section class="block" aria-labelledby="not-h">
<h2 id="not-h">What is not exempt</h2>
<ul class="plain">
<li><strong>The two-midnight rule itself.</strong> “Providers are still required to comply with the 2-midnight rule during the exemption period” (${fr('90 FR 53830')}). The exemption is from certain review, not from the rule (${fr('85 FR 86120')}).</li>
<li><strong>Fraud and abuse review.</strong> CMS or its contractors “may still conduct patient status medical review in cases in which there is evidence of systemic fraud or abuse occurring” (${fr('90 FR 53830')}).</li>
<li><strong>Other payers.</strong> The exemption is a fee-for-service Medicare review policy. Medicare Advantage plans must follow the two-midnight benchmark (${fr('90 FR 53831')}), but this site does not speak to how any plan audits.</li>
<li><strong>Review unrelated to patient status.</strong> Other medical review, such as the medical necessity of the procedure itself and its coding, is not affected (${fr('90 FR 53830')}).</li>
</ul>
</section>

<section class="block" aria-labelledby="long-h">
<h2 id="long-h">How long it lasts</h2>
<dl class="facts facts--wide">
<div><dt>Removed before 2020</dt><dd>None under this rule. For total knee replacement, removed in 2018, CMS separately barred recovery-auditor patient-status review for two years (${fr('82 FR 52362')}).</dd></div>
<div><dt>Removed during 2020</dt><dd>Two years from removal: January 1, 2020 through December 31, 2021 (${fr('84 FR 61365')}; ${fr('85 FR 86300')}).</dd></div>
<div><dt>Removed in 2021 or later</dt><dd>Indefinite: until CMS determines the procedure is more commonly performed outpatient (${fr('85 FR 86119')}; ${fr('90 FR 54082')}).</dd></div>
</dl>
<p>To end a procedure’s exemption, CMS needs Medicare claims showing it “being performed more than 50 percent of the time in the outpatient setting in a single calendar year” (${fr('90 FR 53830')}), and CMS has said the first such end will be announced through notice-and-comment rulemaking, with the process for later years to be set then (${fr('90 FR 53832')}). <strong>CMS has not ended any procedure’s exemption</strong> (${fr('91 FR 70573')}). When it does, this site will show the end date on that code.</p>
</section>

<section class="block" aria-labelledby="gap-h">
<h2 id="gap-h">The 2022 to 2025 conflict in the regulation</h2>
<p>For dates of service in 2023, 2024 and 2025 the regulation contradicted itself. In the CY 2022 rule CMS said it was resuming a two-year exemption for everything removed on or after January 1, 2020, and it rewrote one paragraph of the regulation to say so (${fr('86 FR 63739')}; ${fr('86 FR 63992')}). It did not delete the paragraph that made the exemption indefinite for removals from 2021 on. CMS’s CY 2023 rule still described the exemption as lasting two years (${fr('87 FR 72009')}). In the CY 2026 rule CMS called the leftover paragraph a drafting oversight and said the result was that “the exemption period was not changed to two years as we intended and instead remained the indefinite exemption period” (${fr('90 FR 53829')}).</p>
<p>This matters for ${plural(ctx.disputedCodes, 'code')}: the five that stayed off the list after 2021, and the eleven removed in 2023. On those dates this site reports the exemption as in effect, as CMS now describes it, and flags the conflict.</p>
</section>

<section class="block" aria-labelledby="who-h">
<h2 id="who-h">Which codes</h2>
<p><strong>${num(ctx.exemptNow)} codes are exempt on ${formatDate(ctx.today)}</strong>, the day this page was built. A code that was removed and later put back on the list has no exemption while it is on the list. If it is removed again, this site counts the exemption from the new removal, which is how the regulation reads.</p>
${cohorts}
<p class="note">Look up any code for its exemption on a given date of service: <a href="/">Lookup</a>.</p>
</section>`;
  return layout(ctx, {
    path: '/exemption/', page: 'exemption', title: 'The medical-review exemption for procedures removed from the inpatient-only list', body,
    description: 'Procedures removed from Medicare’s inpatient-only list in 2021 or later are indefinitely exempt from site-of-service denials and RAC patient-status review (42 CFR 412.3(d)(2)). What is exempt, what is not, and which codes.',
  });
}

// ---- methods ------------------------------------------------------------------------------

export function methods(ctx) {
  const { data } = ctx;
  const files = ctx.sources.map((s) => `<tr><td>${out(s.landing, esc(s.label))}</td><td>${esc(s.use)}</td><td><code title="${esc(s.sha256)}">${esc(s.sha256.slice(0, 12))}</code></td></tr>`).join('');
  const gaps = ctx.gaps.map((g) => `<li><strong>${g.year}, ${esc(g.table)}.</strong> ${esc(g.why)} <span class="gap__codes">${g.codes.map((code) => (data.codes[code] ? codeLink(data, code) : esc(code))).join(' ')}</span></li>`).join('');
  const kinds = { surgical: [], visit: [], companion: [], procedure: [] };
  for (const code of ctx.codes) kinds[codeKind(data, code)].push(code);
  const body = `<h1>Methods and sources</h1>
<p class="lede">Every answer on this site comes from a file CMS published. This page says which files, how they are read, where they disagree with each other, and what the site cannot tell you.</p>

<section class="block" aria-labelledby="test-h">
<h2 id="test-h">The test: status indicator C</h2>
<p>CMS marks an inpatient-only service with status indicator C in Addendum B of the outpatient payment system: “Inpatient Procedures. Not paid under OPPS. Admit patient. Bill as inpatient.” (Addendum D1). Addendum B is reissued every quarter, so it gives the status for a date of service. Addendum E, published once a year with the final rule, is the same list as of January 1. This site reads Addendum B and uses Addendum E as a check.</p>
<ul class="plain">
<li><strong>From January 2020:</strong> ${ctx.counts.quarterly} quarterly Addendum B files, one for each quarter through ${monthYear(ctx.lastQuarter)}. Where CMS posted a correction, the correction is used.</li>
<li><strong>2017 to 2019:</strong> the Addendum B published with each year’s final rule, one a year. These date earlier removals, such as knee replacement in 2018. The lookup does not answer for dates before 2020.</li>
<li><strong>${ctx.scheduled ? `${ctx.scheduled}: ` : ''}</strong>${ctx.scheduled ? `the final rule’s Addendum B stands in until CMS posts the January quarterly file. Answers for that year are marked “scheduled”.` : 'The newest year uses CMS’s January quarterly file.'}</li>
</ul>
<p>A date of service is matched to the file in force that day. A code counts as <em>removed</em> when it goes from C to any other active status, as <em>retired</em> when it leaves the file or is marked discontinued while on the list, as <em>new</em> when it first appears already marked C, and as <em>returned</em> when it goes back to C after a removal.</p>
</section>

<section class="block" aria-labelledby="rec-h">
<h2 id="rec-h">Reconciliation</h2>
<p>The build fails unless all of these hold. The latest run: ${ctx.counts.checks} checks, all passing.</p>
<ul class="plain">
<li>Each file’s spreadsheet and its text copy list the same inpatient-only codes.</li>
<li>Each year’s Addendum E equals status C in that rule’s Addendum B and in the January quarterly file: ${ctx.eCounts}.</li>
<li>CMS’s two removal files (298 codes for 2021, 637 for 2027) equal the codes that leave status C on those dates.</li>
<li>Counts CMS states in the rules equal the counts computed from the files. <a href="/history/#rec-h">The table</a></li>
<li>The code lists printed in the Federal Register for 2020 through 2026 equal the computed changes, except for the differences explained below.</li>
<li>${ctx.counts.quotes} passages quoted from the Federal Register appear on the pages cited.</li>
</ul>
<h3>Differences, explained</h3>
<ul class="plain">${gaps}${ctx.notes.map((note) => `<li><strong>From ${formatDate(note.from)}, CMS’s text and files disagree.</strong> For each of these codes: ${esc(note.text)} (${fr(note.cite)}) <span class="gap__codes">${note.codes.map((code) => codeLink(data, code)).join(' ')}</span></li>`).join('')}</ul>
<p>CMS’s removal file for 2021 also carries full procedure descriptions, and several rows have the wrong description for their code. This site does not use CMS’s descriptions.</p>
</section>

<section class="block" aria-labelledby="pay-h">
<h2 id="pay-h">When an inpatient-only service is done on an outpatient</h2>
<p>The OPPS generally does not pay for it, or for the hospital’s other services that day (${out(MANUAL.ch4, 'Medicare Claims Processing Manual, chapter 4, § 180.7')}). What CMS allows:</p>
<ul class="plain">
<li><strong>The patient is then admitted.</strong> An inpatient-only service that the admitting hospital, or an entity it wholly owns or operates, provides on the admission date or in the 3 calendar days before goes on the inpatient claim when it is related to the admission. CMS treats services on the admission date as related. The window is 1 day at hospitals not paid under the inpatient payment system (IPPS), such as psychiatric, rehabilitation, long-term care, children’s and cancer hospitals. It has covered inpatient-only procedures since April 1, 2015 (chapter 4, § 10.12; ${out(MANUAL.r3238, 'Transmittal 3238')}, item 5). It does not apply when the admitting hospital is a critical access hospital (${out(MANUAL.ch3, 'chapter 3, § 40.3')}). The admission itself must still meet 42 CFR 412.3.</li>
<li><strong>The patient dies before admission or transfer.</strong> With modifier CA on the inpatient-only procedure, CMS makes one payment for all the services on the claim (chapter 4, §§ 20.6.7 and 180.7).</li>
<li><strong>CPT calls it a “separate procedure”.</strong> If it is billed with certain other payable procedures, the inpatient-only line is still denied, but CMS pays the other payable services (chapter 4, § 180.7).</li>
</ul>
<h3>Hospitals outside the OPPS</h3>
<p>Status C is a rule of the OPPS. Critical access hospitals, rural emergency hospitals, Indian Health Service hospitals, Maryland hospitals under the state’s payment waiver, and hospitals outside the 50 states, DC and Puerto Rico are not paid under it (${cfr('419.20', '42 CFR 419.20(b)')}), so status C does not decide their outpatient payment. The admission rules in ${cfr('412.3', '42 CFR 412.3')} do cover critical access hospitals.</p>
</section>

<section class="block" aria-labelledby="kind-h">
<h2 id="kind-h">Which codes are surgical</h2>
<p>The regulation’s exception to the two-midnight benchmark is for “a surgical procedure specified by Medicare as inpatient only” (${cfr('412.3', '42 CFR 412.3(d)(2)')}). CMS has also described it more broadly, as covering “services designated under the OPPS as IPO procedures” (${fr('90 FR 53828')}). No CMS file marks which codes are surgical, so this site sorts them by rule, for its wording only:</p>
<ul class="plain">
<li><strong>Surgical</strong> (${num(kinds.surgical.length)}): CPT’s surgery section, 10004 to 69990.</li>
<li><strong>Visits</strong> (${num(kinds.visit.length)}): CPT’s evaluation and management section, 99202 to 99499, including newborn and pediatric critical care days. The site says not to rely on these for the exception.</li>
<li><strong>Services that go with a procedure</strong> (${num(kinds.companion.length)}): anesthesia, 00100 to 01999, and the imaging and perfusion families. The site points to the surgical code.</li>
<li><strong>Everything else</strong> (${num(kinds.procedure.length)}): Category III, HCPCS and medicine-section codes, mostly implants, transplants and catheter procedures. The site states the rule, says the code is outside CPT’s surgery section, and quotes CMS’s broader description.</li>
</ul>
${codeList(data, 'Visits', kinds.visit)}${codeList(data, 'Services that go with a procedure', kinds.companion)}${codeList(data, 'Everything else', kinds.procedure)}
</section>

<section class="block" aria-labelledby="lab-h">
<h2 id="lab-h">Procedure labels</h2>
<p>CPT descriptors belong to the American Medical Association, and showing them needs a license this site does not have. So every label here is original: a short plain-language name written for this site, then checked code by code in a second clinical pass, and tested to make sure none repeats a CMS or AMA descriptor. Labels exist to help you find a code. They can be less specific than the descriptor, and a few may be wrong. If one is, ${out(feedbackHref('/methods/'), 'say so')}.</p>
<p>Body-system groups and procedure families are also this site’s own. CMS’s phase-out uses its own clinical families, which do not line up exactly with these.</p>
</section>

<section class="block" aria-labelledby="lim-h">
<h2 id="lim-h">Limits</h2>
<ul class="plain">
<li>The list governs payment under the OPPS. Some hospitals, critical access hospitals among them, are <a href="#pay-h">not paid under it</a>.</li>
<li>The files are fee-for-service Medicare’s. For coverage beginning January 1, 2024, Medicare Advantage plans must also follow the inpatient-only list and 42 CFR 412.3 when deciding coverage (${cfr('422.101', '42 CFR 422.101(b)(2)')}; ${fr('88 FR 22192')}). What a plan pays a contracted hospital is a matter for the contract. Other payers set their own rules.</li>
<li>Off the inpatient-only list does not mean payable. A code can carry another status that Medicare does not pay on an outpatient claim.</li>
<li>Changes are dated to the first day of the quarter in which Addendum B shows them.</li>
<li>For a code that was never on the list, the site says only that. It has no label and no status history for those codes.</li>
<li>When CPT retires a code and replaces it, the site does not link the old code to the new one.</li>
<li>Exemption status follows the regulation and CMS’s statements in the rules. It is not a prediction of what a contractor will do.</li>
</ul>
</section>

<section class="block" aria-labelledby="upd-h">
<h2 id="upd-h">Updates and data</h2>
<p>The site is rebuilt when CMS posts a quarterly Addendum B (January, April, July, October) and when the annual final rule comes out in November. Data as of ${formatDate(data.built)}.</p>
<p>${out(`${SITE.repo}`, 'The code and the derived tables')} are public under the MIT license: every code’s status by quarter, the reconciliation report, and the script that rebuilds it all from CMS’s files. The CMS downloads themselves are not redistributed, because they carry AMA descriptors. <a href="/data/inpatient-only-history.csv" download>Download the history as CSV</a> (codes, this site’s labels, and each code’s events; no AMA content).</p>
</section>

<section class="block" aria-labelledby="src-h">
<h2 id="src-h">Files</h2>
<p>Each file is pinned by its SHA-256 hash, so a silent replacement by CMS is caught on the next refresh.</p>
${captionedScroller('files-cap', 'CMS files used, what each is used for, and its SHA-256 hash', 'class="check files"', `<thead><tr><th scope="col">File</th><th scope="col">Used for</th><th scope="col">SHA-256</th></tr></thead>
<tbody>${files}</tbody>`)}
<p>Regulations: ${out(CFR['412.3'], '42 CFR 412.3')} (inpatient admissions and the exemption) and ${out(CFR['419.22'], '42 CFR 419.22(n)')} (the list and its elimination).</p>
</section>`;
  return layout(ctx, {
    path: '/methods/', page: 'methods', title: 'Methods and sources', body,
    description: 'How Inpatient Only Lookup is built: CMS’s quarterly Addendum B files, status indicator C, reconciliation against Addendum E and CMS’s published counts, original procedure labels, and limits.',
  });
}

export function notFound(ctx) {
  return layout(ctx, {
    path: '/404.html', page: 'missing', title: 'Page not found', description: 'That page does not exist.',
    body: `<h1>That page does not exist</h1><p class="lede">If you were looking for a code, it may never have been on the inpatient-only list. <a href="/">Look it up</a> to check.</p>`,
  });
}

