import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { modelClient, modelConfig } from "../provider.mjs";

const completion = (content, finish_reason = "stop") =>
  Response.json({ choices: [{ message: { content }, finish_reason }] });

test("defaults to local Ollama and restricts HTTP to loopback", () => {
  assert.deepEqual(modelConfig({}), {
    baseURL: "http://127.0.0.1:11434/v1", model: "qwen2.5:3b", key: "", local: true,
  });
  for (const host of ["localhost", "127.0.0.2", "[::1]"]) {
    assert.equal(modelConfig({ WARBUCKS_MODEL_URL: `http://${host}/v1` }).local, true);
  }
  for (const url of [
    "http://localhost.example", "http://127.0.0.1.example", "http://192.168.1.1",
    "file:///tmp", "https://secret@example.org", "https://example.org/v1?key=secret",
    "https://example.org/#secret", "bad secret",
  ]) {
    assert.throws(() => modelConfig({ WARBUCKS_MODEL_URL: url }), (error) =>
      /WARBUCKS_MODEL_URL/.test(error.message) && !error.message.includes("secret"));
  }
});

test("sends one JSON-mode chat request to a local provider, without auth by default", async (t) => {
  const calls = [];
  const server = createServer(async (req, res) => {
    let body = "";
    req.setEncoding("utf8");
    for await (const chunk of req) body += chunk;
    calls.push({ method: req.method, path: req.url, headers: req.headers, body: JSON.parse(body) });
    res.end(JSON.stringify({ choices: [{ message: { content: '{"answer":"yes"}' } }] }));
  });
  server.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const ask = modelClient(modelConfig({ WARBUCKS_MODEL_URL: `http://127.0.0.1:${server.address().port}/v1/` }));
  const data = { text: "A résumé", model: "ignored" };
  assert.deepEqual(await ask("Return JSON.", data), { answer: "yes" });
  assert.equal(calls.length, 1);
  const [{ method, path, headers, body }] = calls;
  assert.equal(method, "POST");
  assert.equal(path, "/v1/chat/completions");
  assert.equal(headers.authorization, undefined);
  assert.equal(headers["content-type"], "application/json");
  assert.equal(body.model, "qwen2.5:3b");
  assert.deepEqual(body.response_format, { type: "json_object" });
  assert.deepEqual(body.messages, [
    { role: "system", content: "Return JSON." },
    { role: "user", content: JSON.stringify(data) },
  ]);
  assert.ok(body.max_tokens > 0 && body.max_tokens <= 4096);
});

test("uses the configured HTTPS endpoint and bearer key, and accepts fenced JSON", async (t) => {
  const config = modelConfig({
    WARBUCKS_MODEL_URL: "https://provider.example/api/v1/",
    WARBUCKS_MODEL: "custom", WARBUCKS_MODEL_KEY: "secret",
  });
  assert.equal(config.local, false);
  const fetch = t.mock.method(globalThis, "fetch", async () => completion(' ```json\n{"ok":true}\n``` '));
  assert.deepEqual(await modelClient(config)("Answer.", {}), { ok: true });
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, "https://provider.example/api/v1/chat/completions");
  assert.equal(options.redirect, "error");
  assert.equal(new Headers(options.headers).get("authorization"), "Bearer secret");
  assert.equal(JSON.parse(options.body).model, "custom");
  assert.match(JSON.parse(options.body).messages[0].content, /json/i);
  assert.ok(!options.body.includes("secret"));
});

test("reports provider failures without echoing content or retrying", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch");
  const ask = modelClient(modelConfig({ WARBUCKS_MODEL_KEY: "secret" }));
  for (const [status, hint] of [[401, /WARBUCKS_MODEL_KEY/], [404, /WARBUCKS_MODEL/], [429, /limit/i], [503, /503/]]) {
    fetch.mock.mockImplementation(async () => new Response("secret", { status }));
    await assert.rejects(ask("secret", {}), (error) =>
      hint.test(error.message) && !error.message.includes("secret"));
  }
  fetch.mock.mockImplementation(async () => { throw new Error("secret"); });
  await assert.rejects(ask("secret", {}), (error) =>
    /WARBUCKS_MODEL_URL/.test(error.message) && !error.message.includes("secret"));
  assert.equal(fetch.mock.callCount(), 5);
});

test("rejects non-object, malformed, missing and truncated completions", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch");
  const ask = modelClient(modelConfig({}));
  for (const response of [
    new Response("secret"), Response.json({}), completion("null"), completion("[]"),
    completion('"secret"'), completion("secret {}"), completion({}), completion("{}", "length"),
  ]) {
    fetch.mock.mockImplementation(async () => response);
    await assert.rejects(ask("Answer.", {}), (error) =>
      /JSON|truncated/i.test(error.message) && !error.message.includes("secret"));
  }
});

test("bounds both the request and the streamed response without trusting Content-Length", async (t) => {
  const large = "x".repeat(1_000_000);
  const fetch = t.mock.method(globalThis, "fetch", async () => completion(JSON.stringify({ large })));
  const ask = modelClient(modelConfig({}));
  await assert.rejects(ask("Answer.", { large }), /too large/i);
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(ask("Answer.", {}), /too large/i);
  assert.equal(fetch.mock.callCount(), 1);
});

test("honors caller cancellation and a separate deadline for each request", async (t) => {
  const caller = new AbortController();
  const deadline = new AbortController();
  const timeout = t.mock.method(AbortSignal, "timeout", () => deadline.signal);
  const fetch = t.mock.method(globalThis, "fetch", async (_, { signal }) => {
    await once(signal, "abort");
    throw signal.reason;
  });
  const ask = modelClient(modelConfig({}), caller.signal);
  const pending = ask("Answer.", {});
  caller.abort(new Error("secret"));
  await assert.rejects(pending, /cancel/i);
  await assert.rejects(ask("Answer.", {}), /cancel/i);
  assert.equal(fetch.mock.callCount(), 1);
  const second = modelClient(modelConfig({}))("Answer.", {});
  deadline.abort();
  await assert.rejects(second, /timed out/i);
  assert.equal(timeout.mock.calls[0].arguments[0], 120_000);
  assert.ok(timeout.mock.callCount() >= 2);
});
