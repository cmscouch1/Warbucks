import assert from "node:assert/strict";
import test from "node:test";
import { fit, problem, suggest } from "../src/engine.js";
import { extract, field, pdfFields, writingRestriction } from "../src/requirements.js";

const profile = {
  name: "Ravi Patel",
  project: "Science outreach",
  goals: "I plan to teach chemistry.",
  need: "I cannot cover tuition.",
  service: "I volunteer at a shelter.",
  achievements: "I earned an academic award.",
  plan: "I will run workshops.",
  impact: "We measure student attendance.",
  resources: "Materials cost $250.",
  data: "We will archive the survey results.",
};
const draft = (prompt) => suggest(field(prompt), profile, {}).text;

test("specific prompts do not pull in loosely related evidence", () => {
  assert.equal(draft("Project budget justification"), profile.resources);
  assert.equal(draft("Describe your project's community impact"), profile.impact);
  assert.equal(draft("Explain the research data management and sharing plan"), profile.data);
  assert.equal(draft("Explain your academic and career goals"), profile.goals);
  assert.equal(draft("Describe your work experience"), profile.service);
  assert.equal(draft("What is your research experience?"), profile.achievements);
  assert.equal(draft("Describe your project goals"), profile.plan);
  assert.equal(draft("Explain your evaluation methods"), profile.impact);
  assert.equal(draft("Explain your financial need. Do not describe your career goals."), profile.need);
  assert.equal(draft("Describe your financial need. Career goals are optional."), profile.need);
  assert.equal(draft("Describe your community service, not your financial need."), profile.service);
  assert.equal(draft("Describe the project and budget."), `${profile.plan} ${profile.resources}`);
  const joint = draft("Describe your project timeline and evaluation methods.");
  assert.ok(joint.includes(profile.plan) && joint.includes(profile.impact));
});

test("unsupported factual fields and changed instructions do not get prose or stale mappings", () => {
  for (const label of [
    "What is your community service supervisor’s name?",
    "Project start date",
    "Community service hours",
    "Total project cost ($)",
    "Academic advisor email",
  ])
    assert.equal(draft(label), "", label);
  assert.equal(suggest(field("Full name", "Parent name"), profile, {}).text, "");
  assert.equal(draft("Applicant full name"), profile.name);
  assert.equal(draft("What is your project title?"), profile.project);
  assert.equal(draft("Project title (80 characters)"), profile.project);
  assert.equal(draft("Describe your community service"), profile.service);
});

test("ranges, suffix minima, and combined constraints enforce both bounds", () => {
  for (const prompt of [
    "200–500 words",
    "200-500 words",
    "between 200 and 500 words",
    "200 to 500 words",
    "200 words to 500 words",
    "Word limit: 200–500",
    "minimum 200, maximum 500 words",
    "200 words minimum, 500 words maximum",
  ]) {
    const f = field(prompt);
    assert.deepEqual([f.minWords, f.maxWords], [200, 500], prompt);
  }
  const f = field("100 words minimum and a character limit: 1,500");
  assert.equal(f.minWords, 100);
  assert.equal(f.maxWords, undefined);
  assert.equal(f.maxChars, 1500);
  assert.match(problem(f, "Too short"), /At least 100/);
  assert.equal(problem(f, "ok ".repeat(101)), "");
  assert.deepEqual(
    [field("At least 100 words").maxWords, field("Min. 250 characters").minChars],
    [undefined, 250],
  );
});

test("invalid counts cannot corrupt drafts or turn fractions into partial limits", () => {
  for (const prompt of [
    "Describe your future (9007199254740993 words)",
    "Character minimum: 9007199254740993",
    "At least 9,007,199,254,740,993 characters",
    "Minimum 1.5 words",
    "Word limit: 2,000.75",
    "Character maximum: 2e5",
    "Word limit: 200–500.5",
    "0.5–200 words",
    "3e+5 characters",
    "3/4 words",
    "Up to -10 words",
    `${"9".repeat(500)} characters`,
  ]) {
    const { minWords, maxWords, minChars, maxChars } = field(prompt);
    assert.deepEqual([minWords, maxWords, minChars, maxChars], Array(4).fill(undefined), prompt);
  }
  const [valid] = extract("Describe your future (9007199254740993 words, 1,500 characters).");
  assert.equal(valid.maxWords, undefined);
  assert.equal(valid.maxChars, 1500);
  assert.equal(field("100 words; minimum 2.5 characters").maxWords, 100);
  assert.equal(field("At least 30 words, 1,000 words maximum.").minWords, 30);
});

test("writing restrictions return the sponsor's actual sentence, not the entire notice", () => {
  for (const warning of [
    "The use of AI to generate essays or for any part of the application is discouraged.",
    "Do not use generative AI to prepare your responses.",
    "Applicants may not use ChatGPT or similar tools.",
    "We strongly discourage the use of artificial intelligence in your essay.",
    "AI-generated content will not be accepted.",
    "Applications written using AI will be disqualified.",
    "Use of generative AI (e.g. ChatGPT) is strictly prohibited.",
    "Essays must be written without the use of AI tools.",
    "No AI-generated essays.",
    "No use of AI.",
    "Generative AI may not be used.",
    "Artificial intelligence is not to be used.",
    "AI writing tools are not permitted.",
    "The use of large language models is forbidden.",
    "You must not use GenAI to draft application materials.",
    "Responses may not be generated with AI.",
    "AI-generated essays will not be reviewed.",
    "Use of AI will result in disqualification.",
  ]) {
    assert.equal(
      writingRestriction(`Eligibility\nYour essay is required. ${warning} Submit by January 5.`),
      warning,
    );
  }
  for (const text of [
    undefined,
    "",
    "AI-enabled research projects are eligible.",
    "AI use is permitted if disclosed.",
    "The use of AI is not prohibited.",
    "AI use is neither prohibited nor discouraged.",
    "Please avoid plagiarism when using AI tools.",
    "No AI experience is required.",
    "We do not discourage responsible use of AI.",
    "You may use AI to brainstorm. Plagiarism is prohibited.",
    "AI tools are permitted; late submissions will not be accepted.",
    "Describe a time you studied artificial intelligence.",
  ])
    assert.equal(writingRestriction(text), "", text);
});

test("a label cannot override a tighter native limit, nor lose its own limit", () => {
  const fields = pdfFields([
    { label: "Describe goals (50 characters)" },
    { label: "Describe service (50 characters)", maxChars: 80 },
    { label: "Describe plans (50 characters)", maxChars: 20 },
  ]);
  assert.deepEqual(
    fields.map((f) => f.maxChars),
    [50, 50, 20],
  );
  assert.deepEqual(
    fields.map((f) => f.hardMaxChars),
    [null, 80, 20],
  );
  const [zero, short, uncapped] = extract(
    "[Web:0] Name\n[Web:30] Describe goals (50 characters)\n[Web:-1] Name",
    true,
  );
  assert.deepEqual([zero.hardMaxChars, short.hardMaxChars, uncapped.hardMaxChars], [0, 30, null]);
  assert.match(problem(zero, "X"), /Over 0/);
  assert.match(problem({ ...zero, maxChars: 500 }, "X"), /Over 0/);
  assert.match(problem({ maxWords: 0 }, "X"), /Over 0/);
  assert.equal(pdfFields([{ label: "Name", maxChars: 0 }])[0].hardMaxChars, 0);
  assert.equal(short.maxChars, 30);
});

test("web labels retain both native bounds and any tighter sponsor text", () => {
  const imported = extract(
    `[Web:80:5] Email address
[Web:80:5] Describe goals (10–60 characters)
[Web:80:5] Explain your project (2–100 characters)
[Web:-1:12] Describe your goals and service
[Web:80] Name
[Web:-1:0] Major`,
    true,
  );
  assert.deepEqual(
    imported.map((f) => [f.hardMinChars, f.minChars, f.hardMaxChars, f.maxChars]),
    [
      [5, 5, 80, 80],
      [5, 10, 80, 60],
      [5, 5, 80, 80],
      [12, 12, null, undefined],
      [null, undefined, 80, 80],
      [0, 0, null, undefined],
    ],
  );
  const [email, short, , multi] = imported;
  assert.equal(email.portal, true);
  assert.equal(email.prompt, "Email address");
  assert.match(problem({ ...email, minChars: 0 }, "abc"), /At least 5/);
  assert.equal(problem(email, "a@b.c"), "");
  assert.match(problem(short, "1234567"), /At least 10/);
  assert.match(problem(short, "A".repeat(61)), /Over 60/);
  // Individual sentences may be short, but their combined draft meets the minimum.
  const { text } = suggest(multi, { goals: "I teach.", service: "I coach." }, {});
  assert.equal(problem(multi, text), "");
});

test("teacher recommendations and third-party verification remain proof, not narratives", () => {
  const items = extract(`Online Teacher Recommendation:
We’d prefer this to be your computer science teacher if you have one, or a teacher who knows you well
High School Transcript:
Most Recently Filed 1040:
Include a copy of the first two pages of your household’s most recently filed IRS 1040 form(s).
Students must submit a completed Diagnosis Verification Form. This form must be signed by your healthcare professional.`);
  assert.deepEqual(
    items.map((f) => f.label),
    ["Recommendation", "Transcript", "Tax return", "Diagnosis verification form"],
  );
  assert.ok(items.every((f) => f.kind === "proof"));
  assert.match(items[0].prompt, /computer science teacher/);
  assert.deepEqual(extract("Optional online teacher recommendation:"), []);
});

test("essay section headings and personal statement footnotes preserve the actual questions", () => {
  const essays = extract(`Essay responses*
Recipients must demonstrate financial need.
*Essay Topics
The use of AI to generate essays or for any part of the application is discouraged.
Why have you chosen to pursue a degree in your major?
What challenges or obstacles in your life will this scholarship help you overcome?
Describe a person or experience that has been a major influence in your life.
Eligibility
Describe your volunteer service.`);
  assert.deepEqual(
    essays.map((f) => f.kind),
    ["document", "document", "document", "entry"],
  );
  assert.ok(essays.slice(0, 3).every((f) => f.prompt.includes("discouraged")));
  assert.doesNotMatch(essays[3].prompt, /discouraged/);
  const statements = extract(`A personal statement* that demonstrates ambition
*Personal statement topic
“Working towards your college degree can lead to economic mobility. How will you pay it forward?”`);
  assert.equal(statements.length, 1);
  assert.match(statements[0].prompt, /pay it forward/);
});

test("grant requirements distinguish collaboration letters, data sharing, and budget evidence", () => {
  const fields = extract(`Budget and Budget Justification:
Letters of Collaboration: A letter of collaboration is required from each partner organization that appears in the budget.
The budget may include funds to support implementation of the data management and sharing plan.
Data Management and Sharing Plan:
A data management and sharing plan is required.
Project Description: A timeline for implementing the project's milestones and goals should be included.`);
  assert.deepEqual(
    fields.map((f) => f.kind),
    ["budget", "document", "proof", "document", "document"],
  );
  assert.doesNotMatch(fields[0].prompt, /collaboration/i);
  assert.equal(suggest(fields[3], profile, {}).text, profile.data);
  assert.equal(suggest(fields[4], profile, {}).text, profile.plan);
});

test("distinguishes a single essay's topic from separate prompts or proof", () => {
  for (const manual of [false, true]) {
    const result = extract(
      `Essay 1: Describe your career goals (100 words)
Essay 2: Describe your financial need (300 words)
Explain any gaps in your transcript (150 words)
Upload a transcript.`,
      manual,
    );
    assert.deepEqual(
      result.map((f) => [f.kind, f.maxWords]),
      [
        ["document", 100],
        ["document", 300],
        ["entry", 150],
        ["proof", undefined],
      ],
    );
    assert.equal(extract("Submit an essay on your career goals (300 words)", manual).length, 1);
    assert.equal(extract("Submit a personal statement and a transcript.", manual).length, 2);
    assert.equal(extract("Proof of financial need", manual)[0].kind, "proof");
    assert.equal(extract("Please write a letter of recommendation.", manual)[0].kind, "proof");
    assert.equal(extract("Upload a résumé in PDF format.", manual)[0].format, "pdf");
    assert.deepEqual(
      extract("Write a 250-word essay and attach your transcript.", manual).map((f) => [f.kind, f.maxWords]),
      [
        ["document", 250],
        ["proof", undefined],
      ],
    );
    assert.deepEqual(
      extract("Submit a 200-word personal statement and a 500-word essay.", manual).map((f) => f.maxWords),
      [200, 500],
    );
    assert.deepEqual(
      extract("Explain your funding needs and include a budget.", manual).map((f) => f.kind),
      ["entry", "budget"],
    );
    const parts = extract("Project description (200 words); budget justification (100 words)", manual);
    assert.deepEqual(
      parts.map((f) => [f.maxWords, suggest(f, profile, {}).text]),
      [
        [200, profile.plan],
        [100, profile.resources],
      ],
    );
    for (const prompt of [
      "Explain community service and include the number of hours.",
      "Essay: Explain your career goals and how they relate to your research plan.",
    ]) {
      assert.deepEqual(
        extract(prompt, manual).map((f) => f.prompt),
        [prompt],
      );
    }
  }
});

test("only the relevant clause is optional or excluded", () => {
  assert.deepEqual(extract("You do not need to upload a transcript."), []);
  assert.deepEqual(extract("Do not submit a transcript and a résumé."), []);
  assert.deepEqual(extract("An essay and transcript are optional."), []);
  assert.deepEqual(
    extract("Essay required; transcript optional.").map((x) => x.label),
    ["Essay"],
  );
  const [need] = extract("Describe financial need. Do not include your name.");
  assert.match(need.prompt, /Do not include your name/);
  assert.deepEqual(
    extract("Submit an essay. Do not include a transcript.").map((x) => x.label),
    ["Essay"],
  );
  assert.deepEqual(
    extract("Transcript optional. A résumé is required.").map((x) => x.label),
    ["Résumé"],
  );
  assert.deepEqual(
    extract("Submit a transcript and an optional essay.").map((x) => x.label),
    ["Transcript"],
  );
  assert.equal(extract("Essay of no more than 300 words required.")[0].maxWords, 300);
});

test("background mentions of budgets and recommendations are not deliverables", () => {
  assert.deepEqual(
    extract(`Assembly Bill (AB) 107 (Chapter 22, Gabriel, Budget Act of 2024).
Before the Commission may consider any project proposal, the Department shall analyze such project and provide the Commission with recommendations as to the project's feasibility and need.
Points are given to projects that have a portion of cost share identified in the budget.`),
    [],
  );
  assert.deepEqual(extract("Resume classes in September."), []);
  assert.deepEqual(extract("Budget: $5,000\nThe deadline for a 200-word essay has passed."), []);
  assert.deepEqual(
    extract("Include a project budget.\nProvide two letters of recommendation.").map((x) => x.kind),
    ["budget", "proof"],
  );
});

test("role conflicts respect explicit applicant lists and avoid treating a mixed list as exclusive", () => {
  const individual = { kind: "Individual" };
  const mixed = "Who May Submit Proposals: Individuals, institutions of higher education, and nonprofits.";
  for (const applicants of [[], ["21"], ["25"], ["99"]]) {
    assert.equal(fit({ eligibility: mixed, applicants }, individual).conflict, false);
  }
  assert.equal(fit({ applicants: ["25"], eligibility: "Institutions only" }, individual).conflict, true);
  assert.equal(fit({ applicants: ["21"] }, { kind: "Organization" }).conflict, true);
  assert.equal(fit({ applicants: ["12", "21"] }, { kind: "Organization" }).conflict, false);
  assert.equal(
    fit({ source: "ca", eligibility: "Public Agency; Nonprofit\nCalifornia" }, individual).conflict,
    true,
  );
  assert.equal(fit({ source: "ca", eligibility: "Public Agency; Individual" }, individual).conflict, false);
  assert.equal(fit({ eligibility: "Individuals are not eligible to apply." }, individual).conflict, true);
  assert.equal(fit({ eligibility: "Institutions only" }, {}).conflict, false);
});
