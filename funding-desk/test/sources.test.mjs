import assert from 'node:assert/strict';
import test from 'node:test';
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
