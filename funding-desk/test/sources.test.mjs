import assert from 'node:assert/strict';
import test from 'node:test';
import { californiaGrant } from '../california.mjs';
import { sources } from '../sources.mjs';

const { grants, scholarshipamerica, nsf, ofa } = Object.fromEntries(sources.map(s => [s.id, s]));

function mockFetch(t, ...responses) {
  return t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(new URL(url).protocol, 'https:');
    const response = responses.shift();
    assert.notEqual(response, undefined, 'Unexpected request');
    if (response instanceof Response) return response;
    return typeof response === 'string' ? new Response(response) : Response.json(response);
  }).mock;
}

test('Grants.gov pages posted awards, keeps institutional scholarships as grants and reads the ceiling', async t => {
  const hit = {
    title: 'College Scholarships in Science &amp; Math', agency: 'National Science Foundation',
    openDate: '12/03/2024', closeDate: '03/02/2027', oppStatus: 'posted',
  };
  const page = (startRecord, id) => ({ errorcode: 0, data: { startRecord, hitCount: 2, oppHits: [{ ...hit, id }] } });
  const requests = mockFetch(t, page(0, '357498'), page(1, '357499'), {
    errorcode: 0, data: { id: 357498, synopsis: {
      synopsisDesc: '<p>Submit a <b>proposal</b>.</p><p>Include a budget.</p>',
      applicantTypes: [{ id: '25', description: 'Other' }], applicantEligibilityDesc: 'Institutions only',
      estimatedFunding: '120000000', awardCeiling: '5000000', responseDateStr: '2027-03-02-00-00-00',
      fundingDescLinkUrl: 'https://www.nsf.gov/notice', fundingDescLinkDesc: 'Full notice',
    } },
  });
  const items = await grants.list();
  assert.equal(items.length, 2);
  const [item] = items;
  assert.equal(item.id, 'grants:357498');
  assert.equal(item.type, 'Grant');
  assert.equal(item.sponsor, hit.agency);
  assert.equal(item.title, 'College Scholarships in Science & Math');
  assert.equal(item.posted, '2024-12-03');
  assert.equal(item.deadline, '2027-03-02');
  const detail = await grants.detail(item);
  assert.equal(detail.amount, 5000000);
  assert.equal(detail.award, '$5,000,000');
  assert.equal(detail.deadline, item.deadline);
  assert.deepEqual(detail.applicants, ['25']);
  assert.match(detail.instructions, /Submit a proposal\.\nInclude a budget\./);
  assert.match(detail.eligibility, /Institutions only/);
  assert.equal(detail.links[0].url, 'https://www.nsf.gov/notice');
  const calls = requests.calls.map(c => c.arguments);
  assert.match(calls[0][0], /\/search2$/);
  assert.equal(calls[0][1].method, 'POST');
  assert.deepEqual(JSON.parse(calls[1][1].body), { oppStatuses: 'posted', rows: 1000, sortBy: 'openDate|desc', startRecordNum: 1 });
  assert.match(calls[2][0], /\/fetchOpportunity$/);
  assert.deepEqual(JSON.parse(calls[2][1].body), { opportunityId: 357498 });
});

test('Scholarship America follows open pages and prioritizes requirements and selection criteria', async t => {
  const page = (page, slug, amount) => `
    <script>window.FWP_JSON = {"pager":{"page":${page},"total_pages":2}};</script>
    <div class="facetwp-template"><div class="mgpb-listing-item__content">
      <span class="chip">Deadline January 13, 2027</span>
      <a class="mgpb-listing-item__heading" href="/scholarship/${slug}/">${slug}</a>
      <dl><dt>Award Amount</dt><dd>${amount}</dd></dl>
    </div></div>`;
  const requests = mockFetch(t, page(1, 'abbviecommunity', '$2,500 – $5,000'), page(2, 'other', 'Full tuition'), `
    <nav>Newsletter</nav><a class="mgpb-application-banner__link" href="https://example.org/apply">Apply</a>
    <div class="scholarship-content__main">
      <div id="eligibility">First-generation students</div>
      <div id="awards"><li>A statement of educational and career goals and objectives</li></div>
      <div id="requirements"><p>Upload your transcript.</p><p>Include an essay.</p></div>
    </div>`);
  const [item, second] = await scholarshipamerica.list();
  assert.match(requests.calls[1].arguments[0], /\?_scholarship_status=open&_paged=2$/);
  assert.equal(item.type, 'Scholarship');
  assert.equal(item.deadline, '2027-01-13');
  assert.equal(item.amount, 5000);
  assert.equal(second.amount, null);
  assert.equal(second.award, 'Full tuition');
  const d = await scholarshipamerica.detail(item);
  assert.match(d.instructions, /^Upload your transcript\.\nInclude an essay\.\nA statement of educational/);
  assert.doesNotMatch(d.instructions, /Newsletter/);
  assert.equal(d.eligibility, 'First-generation students');
  assert.deepEqual(d.links, [{ label: 'Apply', url: 'https://example.org/apply' }]);
});

test('custom scholarship sections preserve upload directions and explicit ceilings, not income limits', async t => {
  mockFetch(t, `<div class="scholarship-content__main">
    <div id="uploading-creative-work" class="scholarship-content__requirements">Attach a writing sample.</div>
    <div class="scholarship-content__awards">The student will receive up to $20,000. Assets over $500,000 count.</div>
  </div>`);
  const d = await scholarshipamerica.detail({ url: 'https://scholarshipamerica.org/scholarship/example/' });
  assert.equal(d.amount, 20000);
  assert.match(d.instructions, /^Attach a writing sample\./);
});

function rss(link, metadata = '') {
  return `<rss><channel><item><title>STEM award</title><link>${link}</link>${metadata}</item></channel></rss>`;
}

test('NSF reads the full solicitation, separating instructions from navigation and eligibility', async t => {
  mockFetch(t, rss('https://www.nsf.gov/funding/opportunities/stem/nsf27-504/solicitation'), `
    <div class="solicitation">
      <h2>Program</h2><p>Full Proposal Deadline(s):</p><p>February 01, 2027</p>
      <nav>Table of Contents</nav>
      <h3><a id="elig"></a>Eligibility</h3><p>Universities</p>
      <h3><a id="prep"></a>Preparation</h3><p>Include <strong>research plans</strong>.</p>
      <h3><a id="review"></a>Review</h3><p>${'X'.repeat(61000)}</p>
    </div>`);
  const [item] = await nsf.list();
  assert.equal(item.number, 'NSF 27-504');
  assert.equal(item.posted, null);
  const d = await nsf.detail(item);
  assert.equal(d.eligibility, 'Universities');
  assert.equal(d.deadline, '2027-02-01');
  assert.match(d.instructions, /^Include research plans\./);
  assert.doesNotMatch(d.instructions, /Table of Contents/);
  assert.equal(d.instructions.length, 60000);
});

test('OFA keeps every stated application deadline, including labeled rounds', async t => {
  mockFetch(t, rss('https://www.opportunitiesforafricans.com/aub/', `
    <guid>https://www.opportunitiesforafricans.com/?p=103614</guid><pubDate>Tue, 15 Dec 2026 10:15:57 +0000</pubDate>
    <description><![CDATA[<p>Application Deadline: Online Graduate Scholarship: May 17, 2027.On-Campus Graduate Scholarships: March 15, 2027.</p>]]></description>`));
  const [item] = await ofa.list();
  assert.equal(item.deadline, '2027-03-15');
  assert.equal(item.lastDeadline, '2027-05-17');
});

test('Grants.gov expires archived notices and labeled proposal due dates', async t => {
  mockFetch(t,
    { errorcode: 0, data: { startRecord: 0, hitCount: 2, oppHits: [
      { id: '358036', title: 'FAIROS', agency: 'NSF', oppStatus: 'posted', openDate: '01/02/2024', closeDate: '' },
      { id: '318918', title: 'Space Grant', agency: 'NASA', oppStatus: 'posted', openDate: '06/28/2019', closeDate: '' },
    ] } },
    { errorcode: 0, data: { id: 358036, synopsis: {
      synopsisDesc: '<p>Funding Opportunity is Archived, Proposals are not accepted.</p>',
      applicantEligibilityDesc: 'Institutions',
    } } },
    { errorcode: 0, data: { id: 318918, synopsis: {
      synopsisDesc: '<p>Release Date: June 28, 2019; Proposals Due: September 23, 2019</p>',
      applicantEligibilityDesc: 'Institutions',
    } } },
    { errorcode: 0, data: { id: 358036, synopsis: {
      synopsisDesc: '<p>Funding Opportunity is Archived, Proposals are not accepted.</p>',
      applicantEligibilityDesc: 'Institutions',
    } } },
  );
  const items = await grants.list();
  assert.equal(items[0].closed, true);
  assert.equal(items[1].deadline, '2019-09-23');
  const archived = await grants.detail(items[0]);
  assert.equal(archived.closed, true);
});

test('OFA reads RSS dates and removes advertising from the full article', async t => {
  mockFetch(t, rss('https://www.opportunitiesforafricans.com/stem/', `
    <guid>https://www.opportunitiesforafricans.com/?p=123</guid><pubDate>Tue, 15 Dec 2026 10:15:57 +0000</pubDate>
    <description><![CDATA[<p>Application Deadline: 31 January 2027</p>]]></description>`), `
    <article><div class="entry-content">
      <div class="code-block">Advertising</div><p>Study abroad</p><h3>Admission Requirements</h3>
      <p>Graduate students</p><h3>How to Apply</h3><p>Send a resume.</p>
      <a href="javascript:void(0)">invalid</a>
    </div></article>`);
  const [item] = await ofa.list();
  assert.equal(item.id, 'ofa:123');
  assert.equal(item.deadline, '2027-01-31');
  assert.equal(item.posted, '2026-12-15');
  const d = await ofa.detail(item);
  assert.equal(d.eligibility, 'Graduate students');
  assert.match(d.instructions, /Send a resume/);
  assert.doesNotMatch(d.instructions, /Advertising/);
  assert.deepEqual(d.links, []);
});

test('rejects untrusted links, HTTP errors and unexpected layouts', async t => {
  const requests = mockFetch(t, rss('https://www.nsf.gov.example.org/nsf27-504/solicitation'),
    new Response('', { status: 503 }), { errorcode: 1 }, '<html>Unavailable</html>', '<html>Unavailable</html>');
  await assert.rejects(scholarshipamerica.detail({ url: 'https://example.org/' }), /Unexpected/);
  assert.equal(requests.callCount(), 0);
  await assert.rejects(nsf.list(), /Unexpected/);
  await assert.rejects(ofa.list(), /HTTP 503/);
  await assert.rejects(grants.list(), /failed/);
  await assert.rejects(scholarshipamerica.list(), /pagination/);
  await assert.rejects(nsf.list(), /No recognized/);
});

test('a missing application section cannot silently become an empty detail', async t => {
  mockFetch(t, '<nav>Application</nav>', '<div class="solicitation">Archived</div>', '<article></article>');
  for (const source of [scholarshipamerica, nsf, ofa]) {
    await assert.rejects(source.detail({ url: source.url }), /Missing/);
  }
});

test('Grants.gov preserves rolling placeholders without advertising them as deadlines', async t => {
  const dates = ['12/01/2076', '01/01/2099', '02/29/2027', '08/22/2044'];
  mockFetch(t, { errorcode: 0, data: {
    startRecord: 0, hitCount: dates.length,
    oppHits: dates.map((closeDate, i) => ({
      closeDate, id: String(i + 1), title: 'Research', agency: 'NSF', oppStatus: 'posted',
    })),
  } }, { errorcode: 0, data: { id: 1, synopsis: {
    synopsisDesc: 'Robotics', responseDateStr: '2076-12-01-00-00-00', responseDateDesc: 'Proposals accepted anytime',
  } } });
  const rows = await grants.list();
  assert.deepEqual(rows.map(row => row.deadline), [null, null, null, '2044-08-22']);
  assert.equal(rows[0].rawDeadline, dates[0]);
  const detail = await grants.detail(rows[0]);
  assert.equal(detail.deadline, null);
  assert.equal(detail.rawDeadline, '2076-12-01-00-00-00');
  assert.match(detail.instructions, /accepted anytime/);
});

test('NSF indexes finite rounds for expiry, retaining conditional and recurring schedules', async t => {
  const page = schedule => `<div class="solicitation">
    <h2>Program</h2>${schedule}<h3><a id="prep"></a>Prepare</h3><p>Attach proposal.</p>
  </div>`;
  const url = 'https://www.nsf.gov/funding/opportunities/stem/nsf26-526/solicitation';
  mockFetch(t, rss(url),
    page('<p>Application Deadline(s):</p><p>October 19, 2026</p><blockquote>Science</blockquote><p>October 23, 2026</p>'),
    page('<p>Preliminary Proposal Due Date(s) (required):</p><p>December 02, 2026</p><p>Full Proposal Deadline(s):</p><p>July 27, 2027</p><p>Every Other Year Thereafter</p>'),
    page('<p>Full Proposal Deadline(s):</p><p>Proposals Accepted Anytime</p>'));
  const [item] = await nsf.list();
  assert.equal(item.deadline, null);
  assert.equal(item.lastDeadline, '2026-10-23');
  assert.match(item.schedule, /October 19/);
  const recurring = await nsf.detail({ url });
  assert.equal(recurring.deadline, null);
  assert.ok(!recurring.lastDeadline);
  assert.match(recurring.schedule, /Preliminary Proposal/);
  const rolling = await nsf.detail({ url });
  assert.equal(rolling.deadline, null);
  assert.match(rolling.schedule, /Accepted Anytime/);
});

test('NSF detail outage keeps RSS listing and permits a later retry', async t => {
  const url = 'https://www.nsf.gov/funding/opportunities/stem/nsf26-526/solicitation';
  mockFetch(t, rss(url), new Response('', { status: 503 }), rss(url),
    new Response('', { status: 503 }),
    '<div class="solicitation"><h2>Program</h2><h3><a id="prep"></a>Prepare</h3><p>Reconnected.</p></div>');
  const [item] = await nsf.list();
  assert.equal(item.id, 'nsf:26-526');
  const [restored] = await nsf.list([{ ...item, schedule: 'October 23, 2026', lastDeadline: '2026-10-23' }]);
  assert.equal(restored.lastDeadline, '2026-10-23');
  assert.match((await nsf.detail(restored)).instructions, /Reconnected/);
});

test('partial scholarship and grant pages cannot replace a complete catalog', async t => {
  const page = (startRecord, hitCount) => ({ errorcode: 0, data: {
    startRecord, hitCount, oppHits: [{ id: String(startRecord + 1), title: 'Research', agency: 'NSF', oppStatus: 'posted' }],
  } });
  mockFetch(t, page(0, 3), page(1, 2), `
    <script>window.FWP_JSON = {"pager":{"page":1,"total_pages":1,"total_rows":2}};</script>
    <div class="facetwp-template"><div class="mgpb-listing-item__content">
      <a class="mgpb-listing-item__heading" href="/scholarship/first/">First</a>
    </div></div>`);
  await assert.rejects(grants.list(), /search results/);
  await assert.rejects(scholarshipamerica.list(), /pagination/);
});

test('California retains matching requirements and does not present a mixed loan ceiling as grant cash', () => {
  const row = californiaGrant({
    PortalID: 1053, Title: 'Drinking Water', Type: 'Grant; Loan', MatchingFunds: '50%',
    EstAmounts: 'Between $2,000,000.00 and $10,000,000.00', ApplicationDeadline: 'Ongoing',
  });
  assert.equal(row.amount, null);
  assert.match(row.award, /loan/i);
  assert.match(row.detail.instructions, /Matching funds: 50%/);
  assert.match(row.detail.instructions, /\$10,000,000/);
  assert.match(row.detail.instructions, /Grant; Loan/);
});
