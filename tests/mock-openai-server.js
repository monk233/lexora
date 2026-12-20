#!/usr/bin/env node
/**
 * Minimal OpenAI-compatible mock server used by the end-to-end checks.
 *
 *   node tests/mock-openai-server.js [port]
 *
 * Endpoints:
 *   GET  /v1/models
 *   POST /v1/chat/completions   (stream:true -> SSE, stream:false -> JSON)
 *
 * Auth: any non-empty API key is accepted, except the literal "bad-key" which
 * returns 401 to let the error path be tested.
 */

const http = require("node:http");

const port = Number(process.argv[2] || 8770);

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
  });
  response.end(body);
}

function streamChat(response, prompt) {
  response.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  const answer = `[MOCK] 这是翻译结果：${prompt.slice(0, 40)}`;
  const chunks = [];
  for (let index = 0; index < answer.length; index += 3) {
    chunks.push(answer.slice(index, index + 3));
  }
  let index = 0;
  const timer = setInterval(() => {
    if (index >= chunks.length) {
      clearInterval(timer);
      response.write("data: [DONE]\n\n");
      response.end();
      return;
    }
    const payload = {
      id: "chatcmpl-mock",
      object: "chat.completion.chunk",
      model: "mock-qwen",
      choices: [{ index: 0, delta: { content: chunks[index] }, finish_reason: null }],
    };
    response.write(`data: ${JSON.stringify(payload)}\n\n`);
    index += 1;
  }, 15);
  response.on("close", () => clearInterval(timer));
}

const server = http.createServer((request, response) => {
  const url = new URL(request.url, `http://127.0.0.1:${port}`);
  const authorization = String(request.headers.authorization || "");

  if (request.method === "GET" && url.pathname === "/v1/models") {
    if (authorization.includes("bad-key")) {
      sendJson(response, 401, { error: { message: "invalid api key" } });
      return;
    }
    sendJson(response, 200, {
      object: "list",
      data: [{ id: "mock-qwen", object: "model" }],
    });
    return;
  }

  if (request.method === "POST" && url.pathname === "/v1/chat/completions") {
    let raw = "";
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => {
      if (authorization.includes("bad-key")) {
        sendJson(response, 401, { error: { message: "invalid api key" } });
        return;
      }
      let payload = {};
      try {
        payload = JSON.parse(raw || "{}");
      } catch {
        payload = {};
      }
      const messages = Array.isArray(payload.messages) ? payload.messages : [];
      const lastUser = messages.filter((message) => message.role === "user").pop();
      let prompt = "";
      if (lastUser && Array.isArray(lastUser.content)) {
        const textParts = lastUser.content
          .filter((part) => part && part.type === "text")
          .map((part) => String(part.text || ""));
        const imageCount = lastUser.content.filter(
          (part) => part && part.type === "image_url" && part.image_url && part.image_url.url
        ).length;
        prompt = `${imageCount > 0 ? `[images:${imageCount}] ` : ""}${textParts.join(" ")}`;
      } else {
        prompt = String((lastUser && lastUser.content) || "");
      }
      if (payload.stream === true) {
        streamChat(response, prompt);
        return;
      }
      sendJson(response, 200, {
        id: "chatcmpl-mock",
        object: "chat.completion",
        model: "mock-qwen",
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: `[MOCK] 这是翻译结果：${prompt.slice(0, 40)}` },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
      });
    });
    return;
  }

  if (
    request.method === "POST" &&
    ["/v1/tools/search", "/v1/tools/fetch", "/v1/tools/tts"].includes(url.pathname)
  ) {
    let raw = "";
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => {
      let payload = {};
      try {
        payload = JSON.parse(raw || "{}");
      } catch {
        payload = {};
      }
      if (url.pathname === "/v1/tools/search") {
        sendJson(response, 200, {
          results: [
            {
              rerank_score: 2.4,
              title: "Mars water evidence",
              url: "https://example.com/mars-water",
              snippet: "Scientists report new evidence of water on Mars.",
              summary: "A mock search summary about water evidence on Mars for tool E2E.",
              content: "",
              site_name: "Example Science",
              site_icon: null,
              date: "2026-12-01T00:00:00+00:00",
              authority: 3,
            },
          ],
        });
        return;
      }
      if (url.pathname === "/v1/tools/fetch") {
        sendJson(response, 200, {
          title: "Mars water evidence",
          content: "# Mars water evidence\n\nA mock fetched page with details about ancient water on Mars.",
        });
        return;
      }
      const audio = Buffer.alloc(256, 0);
      audio.write("RIFF", 0, "ascii");
      audio.writeUInt32LE(248, 4);
      audio.write("WAVEfmt ", 8, "ascii");
      response.writeHead(200, {
        "content-type": "audio/wav",
        "content-length": audio.length,
      });
      response.end(audio);
    });
    return;
  }

  sendJson(response, 404, { error: { message: "not found" } });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`mock-openai listening on http://127.0.0.1:${port}/v1`);
});
