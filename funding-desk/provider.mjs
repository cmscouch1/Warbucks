const maxBytes = 256 * 1024;

function endpoint(baseURL) {
  const url = URL.parse(baseURL);
  const local =
    url &&
    (url.hostname === "localhost" || url.hostname === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(url.hostname));
  if (
    !url ||
    !/^https?:\/\//i.test(baseURL) ||
    (url.protocol !== "https:" && !local) ||
    url.username ||
    url.password ||
    /[?#\\\s]/.test(baseURL)
  ) {
    throw new Error(
      "Set WARBUCKS_MODEL_URL to an HTTPS or loopback HTTP API base URL without credentials, query or fragment.",
    );
  }
  return { baseURL: url.href.replace(/\/+$/, ""), local };
}

export function modelConfig(env = process.env) {
  const model = env.WARBUCKS_MODEL?.trim() || "qwen2.5:3b";
  const key = env.WARBUCKS_MODEL_KEY?.trim() || "";
  if (model.length > 256 || /[\r\n]/.test(model)) throw new Error("Check the WARBUCKS_MODEL name.");
  if (key.length > 4096 || /[^\x21-\x7e]/.test(key)) throw new Error("Check the WARBUCKS_MODEL_KEY format.");
  return {
    ...endpoint(env.WARBUCKS_MODEL_URL?.trim() || "http://127.0.0.1:11434/v1"),
    model,
    key,
  };
}

function requestBody(model, system, data) {
  let body;
  try {
    body = JSON.stringify({
      model,
      max_tokens: 2048,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: /json/i.test(system) ? system : `${system}\nReturn a JSON object.` },
        { role: "user", content: JSON.stringify(data) },
      ],
    });
  } catch {
    throw new Error("Model input could not be encoded. Use JSON-compatible data.");
  }
  if (Buffer.byteLength(body) > maxBytes) throw new Error("Model request too large. Shorten the input.");
  return body;
}

// Only surface our own messages, never upstream bodies, parser excerpts or transport errors.
class ModelError extends Error {}

function httpError(status) {
  if (status === 401 || status === 403)
    return new ModelError("Model access denied. Check WARBUCKS_MODEL_KEY and model permissions.");
  if (status === 404)
    return new ModelError(
      "Model or endpoint not found. Check WARBUCKS_MODEL_URL and install or select WARBUCKS_MODEL.",
    );
  if (status === 429) return new ModelError("Model rate or quota limit reached. Check usage or try later.");
  if (status === 400 || status === 422)
    return new ModelError("Model rejected the request. Shorten the input or choose a model with JSON mode.");
  return new ModelError(`Model service returned HTTP ${status}. Check the provider and WARBUCKS_MODEL_URL.`);
}

async function readCompletion(response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > maxBytes) throw new ModelError("Model response too large. Request a shorter answer.");
    chunks.push(chunk);
  }
  try {
    const choice = JSON.parse(Buffer.concat(chunks).toString())?.choices?.[0];
    if (choice?.finish_reason === "length")
      throw new ModelError("Model response truncated. Request a shorter answer.");
    const text = choice?.message?.content?.trim();
    const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
    const result = JSON.parse(fenced ? fenced[1] : text);
    if (result && typeof result === "object" && !Array.isArray(result)) return result;
  } catch (error) {
    if (error instanceof ModelError) throw error;
  }
  throw new ModelError("Model did not return a JSON object. Choose a chat model with JSON mode.");
}

export function modelClient({ baseURL, model, key }, signal) {
  const target = endpoint(baseURL);
  const headers = { "Content-Type": "application/json" };
  if (key) headers.Authorization = `Bearer ${key}`;
  return async function ask(system, data) {
    const body = requestBody(model, system, data);
    const deadline = AbortSignal.timeout(120_000);
    const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
    try {
      requestSignal.throwIfAborted();
      const response = await fetch(`${target.baseURL}/chat/completions`, {
        method: "POST",
        redirect: "error",
        signal: requestSignal,
        headers,
        body,
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw httpError(response.status);
      }
      return await readCompletion(response);
    } catch (error) {
      if (signal?.aborted) throw new ModelError("Model request cancelled.");
      if (deadline.aborted)
        throw new ModelError("Model timed out after 120 seconds. Shorten the input or check the provider.");
      if (error instanceof ModelError) throw error;
      const hint = target.local ? "Start the local model service (e.g. Ollama)" : "Check the provider";
      throw new ModelError(
        `Could not reach the model. ${hint} and verify WARBUCKS_MODEL_URL points directly to the API.`,
      );
    }
  };
}
