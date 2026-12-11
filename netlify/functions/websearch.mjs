// /api/websearch — server-side aggregator for Exa, Tavily and Firecrawl.
// Keeps each provider's API key on the server; the browser never sees them.
// Body: { ping: true } -> { configured: { Exa, Tavily, Firecrawl } } (booleans)
// Body: { query, objective } -> { sources: { <Name>: [{title,url,snippet}] | {error:"<code>"} } }
//                                 or { error: "no_sources_configured" }

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function configuredMap() {
  return {
    Exa: !!process.env.EXA_API_KEY,
    Tavily: !!process.env.TAVILY_API_KEY,
    Firecrawl: !!process.env.FIRECRAWL_API_KEY
  };
}

async function searchExa(query) {
  const key = process.env.EXA_API_KEY;
  const res = await fetch("https://api.exa.ai/search", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": key },
    body: JSON.stringify({
      query,
      type: "auto",
      numResults: 4,
      contents: { highlights: true, summary: true }
    })
  });
  if (res.status === 401 || res.status === 403) {
    const err = new Error("invalid_api_key");
    err.code = "invalid_api_key";
    throw err;
  }
  if (!res.ok) {
    const err = new Error("server_unavailable");
    err.code = "server_unavailable";
    throw err;
  }
  const data = await res.json();
  const results = (data && data.results) || [];
  return results.slice(0, 4).map((r) => ({
    title: r.title || "(senza titolo)",
    url: r.url || "",
    snippet: String((r.summary || (r.highlights && r.highlights[0]) || "")).slice(0, 220)
  }));
}

async function searchTavily(query) {
  const key = process.env.TAVILY_API_KEY;
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + key
    },
    body: JSON.stringify({ query, search_depth: "advanced", max_results: 4 })
  });
  if (res.status === 401 || res.status === 403) {
    const err = new Error("invalid_api_key");
    err.code = "invalid_api_key";
    throw err;
  }
  if (!res.ok) {
    const err = new Error("server_unavailable");
    err.code = "server_unavailable";
    throw err;
  }
  const data = await res.json();
  const results = (data && data.results) || [];
  return results.slice(0, 4).map((r) => ({
    title: r.title || "(senza titolo)",
    url: r.url || "",
    snippet: String(r.content || "").slice(0, 220)
  }));
}

async function searchFirecrawl(query) {
  const key = process.env.FIRECRAWL_API_KEY;
  const res = await fetch("https://api.firecrawl.dev/v2/search", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + key
    },
    body: JSON.stringify({ query, limit: 4 })
  });
  if (res.status === 401 || res.status === 403) {
    const err = new Error("invalid_api_key");
    err.code = "invalid_api_key";
    throw err;
  }
  if (!res.ok) {
    const err = new Error("server_unavailable");
    err.code = "server_unavailable";
    throw err;
  }
  const data = await res.json();
  const web = (data && data.data && data.data.web) || [];
  return web.slice(0, 4).map((r) => ({
    title: r.title || "(senza titolo)",
    url: r.url || "",
    snippet: String(r.description || "").slice(0, 220)
  }));
}

const PROVIDERS = { Exa: searchExa, Tavily: searchTavily, Firecrawl: searchFirecrawl };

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

  if (body && body.ping) {
    return json(200, { configured: configuredMap() });
  }

  const query = body && body.query;
  if (!query || typeof query !== "string") {
    return json(400, { error: "invalid_request" });
  }

  const configured = configuredMap();
  const activeNames = Object.keys(PROVIDERS).filter((name) => configured[name]);

  if (!activeNames.length) {
    return json(200, { error: "no_sources_configured" });
  }

  const settled = await Promise.allSettled(
    activeNames.map((name) => PROVIDERS[name](query))
  );

  const sources = {};
  settled.forEach((result, i) => {
    const name = activeNames[i];
    if (result.status === "fulfilled") {
      sources[name] = result.value;
    } else {
      sources[name] = { error: (result.reason && result.reason.code) || "server_unavailable" };
    }
  });

  return json(200, { sources });
};

export const config = {
  path: "/api/websearch"
};
