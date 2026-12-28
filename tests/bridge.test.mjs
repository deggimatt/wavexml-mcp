import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import { resolve } from "node:path";
import test from "node:test";

const BIN_PATH = resolve("dist/index.js");
const CATALOG_PATH = resolve("dist/catalog.json");

function createStdioClient(env = {}) {
  const child = spawn(process.execPath, [BIN_PATH], {
    env: { ...process.env, ...env },
    stdio: ["pipe", "pipe", "pipe"],
  });

  let stdoutBuffer = "";
  let stderrBuffer = "";
  const pending = new Map();

  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderrBuffer += chunk;
  });
  child.stdout.on("data", (chunk) => {
    stdoutBuffer += chunk;
    let newlineIndex = stdoutBuffer.indexOf("\n");
    while (newlineIndex >= 0) {
      const line = stdoutBuffer.slice(0, newlineIndex).trim();
      stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
      if (line) {
        const msg = JSON.parse(line);
        const entry = pending.get(msg.id);
        if (entry) {
          pending.delete(msg.id);
          entry.resolve(msg);
        }
      }
      newlineIndex = stdoutBuffer.indexOf("\n");
    }
  });

  function send(method, params, id) {
    return new Promise((resolveMsg, rejectMsg) => {
      const payload =
        id === undefined
          ? { jsonrpc: "2.0", method, params }
          : { jsonrpc: "2.0", id, method, params };
      if (id !== undefined) {
        const timer = setTimeout(() => {
          pending.delete(id);
          rejectMsg(new Error(`Timed out waiting for id=${id} (${method}). stderr: ${stderrBuffer}`));
        }, 5000);
        pending.set(id, {
          resolve: (msg) => {
            clearTimeout(timer);
            resolveMsg(msg);
          },
        });
      }
      child.stdin.write(`${JSON.stringify(payload)}\n`);
      if (id === undefined) resolveMsg(null);
    });
  }

  async function close() {
    child.stdin.end();
    await new Promise((res) => {
      if (child.exitCode !== null) return res();
      child.once("exit", res);
      setTimeout(() => {
        child.kill("SIGTERM");
        res();
      }, 2000).unref();
    });
  }

  return { send, close, getStderr: () => stderrBuffer };
}

test("catalog hygiene: 50 public tools, edit prompt, no private paths or rules", () => {
  const raw = readFileSync(CATALOG_PATH, "utf8");
  const catalog = JSON.parse(raw);

  assert.equal(catalog.appVersion, "2.0.6");
  assert.ok(Array.isArray(catalog.tools));
  assert.equal(catalog.tools.length, 50);
  assert.ok(Array.isArray(catalog.prompts));
  assert.equal(catalog.prompts.length, 1);
  assert.equal(catalog.prompts[0].name, "edit");

  for (const tool of catalog.tools) {
    assert.equal(typeof tool.name, "string");
    assert.ok(tool.name.length > 0);
    assert.equal(typeof tool.description, "string");
    assert.ok(tool.description.length > 0);
    assert.equal(tool.inputSchema?.type, "object");
    assert.equal(typeof tool.annotations?.readOnlyHint, "boolean");
    assert.equal(typeof tool.annotations?.destructiveHint, "boolean");
    assert.equal(typeof tool.annotations?.openWorldHint, "boolean");
  }

  assert.doesNotMatch(
    raw,
    /\/Users\/|\/home\/|[A-Z]:\\Users\\|gho_|sk-[a-zA-Z0-9]{10,}|Bearer\s+[a-zA-Z0-9]/i
  );
});

test("offline introspection mode exposes full catalog and guides user on tools/call", async () => {
  const client = createStdioClient({
    WAVEXML_MCP_URL: "http://127.0.0.1:1/mcp",
    WAVEXML_MCP_PROBE_TIMEOUT_MS: "500",
  });

  try {
    const init = await client.send(
      "initialize",
      {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test-client", version: "1.0.0" },
      },
      1
    );
    assert.equal(init.result?.serverInfo?.name, "wavexml-mcp");
    assert.equal(init.result?.serverInfo?.version, "2.0.6");
    assert.ok(init.result?.capabilities?.tools);
    assert.ok(init.result?.capabilities?.prompts);
    assert.ok(init.result?.capabilities?.resources);

    await client.send("notifications/initialized", {});

    const tools = await client.send("tools/list", {}, 2);
    assert.equal(tools.result?.tools?.length, 50);
    for (const tool of tools.result.tools) {
      assert.equal(typeof tool.name, "string");
      assert.equal(typeof tool.description, "string");
      assert.equal(tool.inputSchema?.type, "object");
      assert.equal(typeof tool.annotations?.readOnlyHint, "boolean");
    }

    const prompts = await client.send("prompts/list", {}, 3);
    assert.equal(prompts.result?.prompts?.length, 1);
    assert.equal(prompts.result.prompts[0].name, "edit");

    const editPrompt = await client.send(
      "prompts/get",
      { name: "edit", arguments: { what: "the speeches", footage: "/path/to/shoot" } },
      4
    );
    assert.ok(Array.isArray(editPrompt.result?.messages));
    assert.equal(editPrompt.result.messages.length, 1);
    assert.match(editPrompt.result.messages[0].content.text, /the speeches/);

    const resources = await client.send("resources/list", {}, 5);
    assert.deepEqual(resources.result?.resources, []);

    const call = await client.send("tools/call", { name: "get_open_timeline", arguments: {} }, 6);
    assert.equal(call.result?.isError, true);
    assert.match(call.result?.content?.[0]?.text ?? "", /WaveXML/);
    assert.match(call.result?.content?.[0]?.text ?? "", /https:\/\/wavexml\.com\/ai/);

    assert.equal(client.getStderr(), "");
  } finally {
    await client.close();
  }
});

test("live HTTP bridge mode sends Content-Length, tracks Mcp-Session-Id, and forwards calls", async () => {
  const seen = [];
  const issuedSession = "mock-session-12345";

  const mockServer = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const bodyStr = Buffer.concat(chunks).toString("utf8");
      const msg = JSON.parse(bodyStr);
      seen.push({
        method: msg.method,
        contentLength: req.headers["content-length"],
        transferEncoding: req.headers["transfer-encoding"],
        sessionId: req.headers["mcp-session-id"],
        bodyBytes: Buffer.byteLength(bodyStr, "utf8"),
      });

      if (msg.method === "initialize") {
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Mcp-Session-Id": issuedSession,
        });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              protocolVersion: "2025-06-18",
              capabilities: { tools: { listChanged: false } },
              serverInfo: { name: "wavexml", version: "2.0.6" },
            },
          })
        );
        return;
      }

      if (msg.method === "notifications/initialized") {
        res.writeHead(202);
        res.end();
        return;
      }

      if (msg.method === "tools/list") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              tools: [
                {
                  name: "get_open_timeline",
                  description: "Mock live tool",
                  inputSchema: { type: "object", properties: {} },
                  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
                },
              ],
            },
          })
        );
        return;
      }

      if (msg.method === "tools/call") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              content: [{ type: "text", text: JSON.stringify({ open: true, tool: msg.params.name }) }],
            },
          })
        );
        return;
      }

      res.writeHead(404);
      res.end();
    });
  });

  await new Promise((resolveListen) => mockServer.listen(0, "127.0.0.1", resolveListen));
  const address = mockServer.address();
  const mockUrl = `http://127.0.0.1:${address.port}/mcp`;

  const client = createStdioClient({ WAVEXML_MCP_URL: mockUrl });
  try {
    await client.send(
      "initialize",
      {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test-client", version: "1.0.0" },
      },
      1
    );
    await client.send("notifications/initialized", {});

    const tools = await client.send("tools/list", {}, 2);
    assert.equal(tools.result?.tools?.length, 1);
    assert.equal(tools.result.tools[0].description, "Mock live tool");

    const call = await client.send("tools/call", { name: "get_open_timeline", arguments: {} }, 3);
    assert.equal(call.result?.isError, undefined);
    assert.deepEqual(JSON.parse(call.result.content[0].text), {
      open: true,
      tool: "get_open_timeline",
    });

    assert.ok(seen.length >= 4);
    for (const req of seen) {
      assert.match(req.contentLength ?? "", /^\d+$/);
      assert.equal(Number(req.contentLength), req.bodyBytes);
      assert.equal(req.transferEncoding, undefined);
    }

    const callSeen = seen.find((req) => req.method === "tools/call");
    assert.equal(callSeen?.sessionId, issuedSession);
    const listSeen = seen.find((req) => req.method === "tools/list");
    assert.equal(listSeen?.sessionId, issuedSession);
  } finally {
    await client.close();
    await new Promise((resolveClose) => mockServer.close(resolveClose));
  }
});
