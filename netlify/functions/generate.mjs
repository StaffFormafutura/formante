// /api/generate — server-side proxy to the Anthropic Messages API.
// Keeps ANTHROPIC_API_KEY on the server; the browser never sees it.
// Body: { prompt: string, mode: "json" | "text" }
// Response: { data: object } for mode "json" (already parsed),
//           { data: { text: string } } for mode "text"
// On failure: { error: "<code>" } with a matching HTTP status.

const ANTHROPIC_VERSION = "2026-10-21";
const MODEL = "claude-sonnet-5-5";
const MAX_PROMPT_CHARS = 20000;

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function stripCodeFence(text) {
  var t = String(text || "").trim();
  var m = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (m) return m[1].trim();
  return t;
}

export default async (req) => {
  if (req.method !== "POST") {
    return json(405, { error: "method_not_allowed" });
  }

  let body;
  try {
    body = await req.json();
  } catch (e) {
    return json(400, { error: "invalid_request" });
  }

  const prompt = body && body.prompt;
  const mode = (body && body.mode) === "json" ? "json" : "text";

  if (!prompt || typeof prompt !== "string") {
    return json(400, { error: "invalid_request" });
  }
  if (prompt.length > MAX_PROMPT_CHARS) {
    return json(400, { error: "prompt_too_large" });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return json(500, { error: "missing_api_key" });
  }

  let upstream;
  try {
    upstream = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": ANTHROPIC_VERSION
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 1024,
        system:
          mode === "json"
            ? "Rispondi SOLO con un oggetto JSON valido, senza testo prima o dopo, senza blocchi di codice markdown."
            : "Rispondi in italiano, in prosa, senza markdown.",
        messages: [{ role: "user", content: prompt }]
      })
    });
  } catch (e) {
    return json(502, { error: "network_error" });
  }

  if (upstream.status === 401 || upstream.status === 403) {
    return json(401, { error: "invalid_api_key" });
  }
  if (upstream.status === 429) {
    return json(429, { error: "rate_limited" });
  }
  if (!upstream.ok) {
    return json(502, { error: "upstream_error" });
  }

  let payload;
  try {
    payload = await upstream.json();
  } catch (e) {
    return json(502, { error: "upstream_error" });
  }

  const blocks = (payload && payload.content) || [];
  const text = blocks
    .filter((b) => b && b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("\n")
    .trim();

  if (!text) {
    return json(502, { error: "upstream_error" });
  }

  if (mode === "text") {
    return json(200, { data: { text } });
  }

  try {
    const parsed = JSON.parse(stripCodeFence(text));
    return json(200, { data: parsed });
  } catch (e) {
    return json(502, { error: "invalid_json" });
  }
};

export const config = {
  path: "/api/generate"
};
