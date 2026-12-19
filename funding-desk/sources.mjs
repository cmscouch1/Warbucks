import { load } from 'cheerio';

const grantsApi = 'https://api.grants.gov/v1/api/';
const scholarships = 'https://scholarshipamerica.org/students/browse-scholarships/';
const nsfFeed = 'https://www.nsf.gov/rss/rss_www_funding_pgm_annc_inf.xml';
const ofaFeed = 'https://www.opportunitiesforafricans.com/category/scholarships/feed/';

function trusted(url, source) {
  const target = new URL(url, source);
  if (!url || target.protocol !== 'https:' || target.origin !== new URL(source).origin || target.username || target.password) {
    throw new Error('Unexpected funding source URL');
  }
  return target.href;
}

async function request(url, source, payload) {
  const response = await fetch(trusted(url, source), {
    redirect: 'error',
    signal: AbortSignal.timeout(12_000),
    ...(payload && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    }),
  });
  if (!response.ok) throw new Error(`${new URL(source).hostname}: HTTP ${response.status}`);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 8_000_000) throw new Error('Oversized funding response');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString();
}

const clean = text => text.replace(/\s+/g, ' ').trim();
const lines = (...parts) => parts.filter(Boolean).join('\n').slice(0, 60_000);

function text(nodes) {
  const skip = 'script, style, iframe, nav, noscript, .code-block, [hidden]';
  const copy = nodes.not(skip).clone();
  copy.find(skip).remove();
  copy.find('br, p, li, h2, h3, h4, h5, div, tr, td, blockquote').before('\n').after('\n');
  return copy.map(i => copy.eq(i).text()).get().join('\n')
    .split('\n').map(clean).filter(Boolean).join('\n');
}

function plain(html) {
  if (!html) return '';
  return /[<&]/.test(html) ? text(load(html).root()) : html.trim();
}

// External application links are for display only. Never fetch them.
function links(nodes, base) {
  const result = new Map();
  nodes.each((i, a) => {
    const href = a.attribs.href;
    if (!href || href.startsWith('#') || !URL.canParse(href, base)) return;
    const url = new URL(href, base);
    if (url.protocol === 'https:' && !url.username && !url.password) {
      result.set(url.href, { label: clean(nodes.eq(i).text()).slice(0, 150) || url.hostname, url: url.href });
    }
  });
  return [...result.values()].slice(0, 20);
}

function date(value) {
  const match = value?.match(/\b(?:\d{4}-\d\d-\d\d|\d{1,2}\/\d{1,2}\/\d{4}|[A-Za-z]{3,9} \d{1,2},? \d{4}|\d{1,2} [A-Za-z]{3,9} \d{4})\b/);
  if (!match) return null;
  const parsed = Date.parse(`${match[0]} UTC`);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : null;
}

function scholarshipAward(label) {
  const award = clean(label) || null;
  const amounts = award && !/at least|minimum|CAD|Canadian/i.test(award)
    ? [...award.matchAll(/\$\s*([\d,]+(?:\.\d+)?)/g)].map(m => Number(m[1].replaceAll(',', '')))
    : [];
  return { award, amount: amounts.length ? Math.max(...amounts) : null };
}

async function grantsData(endpoint, body) {
  const { data, errorcode } = JSON.parse(await request(grantsApi + endpoint, grantsApi, body));
  if (Number(errorcode) !== 0 || !data || data.errorMsgs?.length || data.errorMessages?.length) {
    throw new Error(`Grants.gov ${endpoint} failed`);
  }
  return data;
}

const grants = {
  id: 'grants', name: 'Grants.gov', url: 'https://www.grants.gov/search-grants',
  scope: 'Posted U.S. federal opportunities',
  async list() {
    const items = [];
    for (;;) {
      const { oppHits, hitCount, startRecord } = await grantsData('search2', {
        oppStatuses: 'posted', rows: 1000, sortBy: 'openDate|desc', startRecordNum: items.length,
      });
      if (!Array.isArray(oppHits) || !Number.isInteger(hitCount) || startRecord !== items.length ||
          (!oppHits.length && hitCount !== 0) || hitCount > 100_000) {
        throw new Error('Unexpected Grants.gov search results');
      }
      for (const hit of oppHits) {
        if (!/^\d+$/.test(hit.id) || !hit.title || !hit.agency || hit.oppStatus !== 'posted') {
          throw new Error('Unexpected Grants.gov listing');
        }
        items.push({
          id: `grants:${hit.id}`, source: 'grants', number: hit.number,
          title: plain(hit.title), sponsor: plain(hit.agency),
          type: /\bfellowships?\b/i.test(hit.title) ? 'Fellowship' : 'Grant',
          url: `https://www.grants.gov/search-results-detail/${hit.id}`,
          deadline: date(hit.closeDate), posted: date(hit.openDate), amount: null, award: null,
        });
      }
      if (items.length >= hitCount) return items;
    }
  },
  async detail(item) {
    const id = item.id.match(/^grants:(\d+)$/)?.[1];
    if (!id) throw new Error('Invalid Grants.gov ID');
    const { synopsis: s, id: returned } = await grantsData('fetchOpportunity', { opportunityId: Number(id) });
    if (String(returned) !== id || !s?.synopsisDesc) throw new Error('Missing Grants.gov synopsis');
    const $ = load(s.synopsisDesc);
    if (s.fundingDescLinkUrl) {
      $('body').append($('<a>').attr('href', s.fundingDescLinkUrl).text(s.fundingDescLinkDesc || 'Full announcement'));
    }
    const applicants = s.applicantTypes || [];
    const summary = plain(s.synopsisDesc);
    if (!summary) throw new Error('Empty Grants.gov synopsis');
    const eligibility = lines(plain(s.applicantEligibilityDesc), ...applicants.map(a => plain(a.description)));
    const amount = Number(s.awardCeiling);
    const deadline = date(s.responseDateStr);
    return {
      summary, eligibility, applicants: applicants.map(a => String(a.id)),
      instructions: lines(plain(s.responseDateDesc), summary, eligibility),
      links: links($('a'), grants.url),
      ...(amount > 0 && Number.isFinite(amount) && { amount, award: `$${amount.toLocaleString('en-US')}` }),
      ...(deadline && { deadline }),
    };
  },
};

const scholarshipAmerica = {
  id: 'scholarshipamerica', name: 'Scholarship America', url: scholarships,
  scope: 'Open student scholarships',
  async list() {
    const items = [];
    for (let page = 1; page <= 100; page++) {
      const url = `${scholarships}?_scholarship_status=open${page > 1 ? `&_paged=${page}` : ''}`;
      const html = await request(url, scholarships);
      const $ = load(html);
      // Read the public FacetWP pagination metadata without executing page scripts.
      const pager = JSON.parse(html.match(/"pager"\s*:\s*(\{[^}]*\})/)?.[1] || '{}');
      const cards = $('.facetwp-template .mgpb-listing-item__content');
      if (pager.page !== page || !Number.isInteger(pager.total_pages) || (!cards.length && pager.total_rows !== 0)) {
        throw new Error('Unexpected Scholarship America results or pagination');
      }
      cards.each((_, node) => {
        const card = $(node);
        const heading = card.find('.mgpb-listing-item__heading');
        const url = trusted(heading.attr('href'), scholarships);
        const slug = new URL(url).pathname.match(/^\/scholarship\/([\w-]+)\/?$/)?.[1];
        const title = clean(heading.text());
        if (!slug || !title) throw new Error('Unexpected scholarship card');
        items.push({
          id: `scholarshipamerica:${slug}`, source: 'scholarshipamerica', title, url,
          sponsor: 'Via Scholarship America', type: 'Scholarship', posted: null,
          deadline: date(clean(card.find('.chip').text())),
          summary: clean(card.find('.mgpb-listing-item__excerpt').text()),
          ...scholarshipAward(card.find('dt:contains("Award Amount")').next('dd').text()),
        });
      });
      if (page >= pager.total_pages) return items;
    }
    throw new Error('Excessive Scholarship America page count');
  },
  async detail(item) {
    const $ = load(await request(item.url, scholarships));
    const main = $('.scholarship-content__main');
    const requirements = main.children('.scholarship-content__requirements, #requirements');
    const awards = main.children('.scholarship-content__awards, #awards');
    const criteria = main.children('.scholarship-content__eligibility, #eligibility');
    const eligibility = text(criteria);
    const rest = main.children().not(requirements).not(awards).not(criteria).not('.scholarship-content__intro');
    const selection = text(awards);
    const instructions = lines(text(requirements), selection, eligibility, text(rest));
    if (!instructions) throw new Error('Missing scholarship notice');
    // A few programs disclose the ceiling only in the selection notice.
    const label = $('dt:contains("Award Amount")').next('dd').first().text() ||
      selection.match(/will receive (up to \$[\d,]+)/i)?.[1];
    return {
      summary: text($('.mgpb-hero__description')) || text(main.find('.scholarship-content__intro-text')) || item.summary || '',
      eligibility, instructions, ...(label && scholarshipAward(label)),
      links: links($('.mgpb-application-banner__link, .scholarship-content__main a'), item.url),
    };
  },
};

async function feed(url, parseItem) {
  const $ = load(await request(url, url), { xml: true });
  const items = $('rss > channel > item').map((_, node) => {
    const value = tag => $(node).children(tag).text().trim();
    const title = clean(value('title'));
    if (!title || !value('link')) throw new Error('Malformed RSS item');
    const link = trusted(value('link'), url);
    return parseItem({
      title, url: link, posted: date(value('pubDate')), amount: null, award: null, deadline: null,
    }, value);
  }).get();
  if (!items.length) throw new Error(`No recognized notices in ${new URL(url).hostname} feed`);
  return items;
}

const nsf = {
  id: 'nsf', name: 'National Science Foundation', url: nsfFeed,
  scope: 'Recent NSF solicitations',
  async list() {
    return feed(nsfFeed, item => {
      const number = item.url.match(/\/nsf(\d+-\d+)\/solicitation\/?$/i)?.[1];
      if (!number) return null;
      return {
        ...item, id: `nsf:${number}`, source: 'nsf', number: `NSF ${number}`,
        sponsor: 'National Science Foundation', type: /fellowship/i.test(item.title) ? 'Fellowship' : 'Grant',
      };
    });
  },
  async detail(item) {
    const $ = load(await request(item.url, nsfFeed));
    const section = id => $(`.solicitation #${id}`).closest('h3').nextUntil('h3');
    const prep = section('prep');
    const instructions = text(prep);
    if (!instructions) throw new Error('Missing NSF application instructions');
    const synopsis = section('summary').filter('p:contains("Synopsis of Program")').next();
    const schedule = text($('.solicitation').children().first().nextUntil('h3, nav').not('table'));
    // Keep all tracks and preliminary deadlines in the notice; only expose a single unambiguous date.
    const deadline = /(?:Full Proposal|Application) Deadline/i.test(schedule) &&
      schedule.match(/\b20\d\d\b/g)?.length === 1 && date(schedule);
    return {
      summary: text(synopsis) || text(section('pgm_desc_txt')).slice(0, 3000),
      eligibility: text(section('elig')),
      instructions: lines(instructions, schedule, text(section('review')), text(section('awd_info'))),
      links: links(prep.find('a'), item.url),
      ...(deadline && { deadline }),
    };
  },
};

const ofa = {
  id: 'ofa', name: 'Opportunities for Africans', url: ofaFeed,
  scope: 'Recent international student scholarships for Africans',
  async list() {
    return feed(ofaFeed, (item, value) => {
      const id = value('guid').match(/[?&]p=(\d+)/)?.[1] || new URL(item.url).pathname.split('/')[1];
      if (!id) throw new Error('Missing scholarship identifier');
      const summary = plain(value('description')).split('\n')[0];
      const deadline = date(summary.match(/Application Deadline:\s*([^.:]{1,45})/i)?.[1]);
      return {
        ...item, id: `ofa:${id}`, source: 'ofa', sponsor: 'Via Opportunities for Africans',
        type: /fellowship/i.test(item.title) ? 'Fellowship' : 'Scholarship',
        award: item.title.match(/\bFully Funded\b/i)?.[0] || null, deadline, summary,
      };
    });
  },
  async detail(item) {
    const $ = load(await request(item.url, ofaFeed));
    const article = $('article .entry-content').first();
    article.find('.code-block, .penci-post-countview-number-check, script, ins, style').remove();
    const notice = text(article);
    if (!notice) throw new Error('Missing scholarship article');
    const apply = notice.search(/^(?:How to Apply|Application Process|Required Documents)\b/im);
    const instructions = apply > 0 ? lines(notice.slice(apply), notice.slice(0, apply).trim()) : lines(notice);
    const start = notice.search(/^(?:Eligibility|(?:Minimum |Admission )?Requirements|Who can apply)\b/im);
    const eligibility = start < 0 ? '' : notice.slice(start)
      .replace(/^[^\n]*\n/, '')
      .split(/^(?:How to Apply|(?:Bursary )?Benefits|Application (?:Process|Requirements)|For More Information)/im)[0].trim();
    return {
      summary: text(article.find('p').not(':contains("Application Deadline")').first()) || item.summary || '',
      eligibility, instructions, links: links(article.find('a'), item.url),
    };
  },
};

export const sources = [grants, scholarshipAmerica, nsf, ofa];
