import http from "node:http";
import https from "node:https";

export interface WaveXmlClientOptions {
  endpoint?: string;
  probeTimeoutMs?: number;
  callTimeoutMs?: number;
  clientVersion?: string;
}

export class WaveXmlConnectionError extends Error {
  public readonly endpoint: string;

  constructor(endpoint: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "WaveXmlConnectionError";
    this.endpoint = endpoint;
  }
}

export class WaveXmlRpcError extends Error {
  public readonly code: number;
  public readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = "WaveXmlRpcError";
    this.code = code;
    this.data = data;
  }
}

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

interface HttpPostResult {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

const DEFAULT_ENDPOINT = "http://127.0.0.1:47390/mcp";
const DEFAULT_PROBE_TIMEOUT_MS = 1500;
const DEFAULT_CALL_TIMEOUT_MS = 600_000;
const PROTOCOL_VERSION = "2025-06-18";

const CONNECTION_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EPIPE",
  "ETIMEDOUT",
  "EAI_AGAIN",
]);

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return fallback;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function validateEndpoint(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch (err) {
    throw new Error(`Invalid WAVEXML_MCP_URL: "${raw}"`, { cause: err });
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(
      `Unsupported WAVEXML_MCP_URL protocol "${url.protocol}" (expected http: or https:)`
    );
  }
  return url;
}

function parseRpcBody(body: string, contentType: string | undefined): JsonRpcResponse | null {
  const trimmed = body.trim();
  if (!trimmed) return null;

  if (contentType?.toLowerCase().includes("text/event-stream") || trimmed.startsWith("data:") || trimmed.startsWith("event:")) {
    const lines = trimmed.split(/\r?\n/);
    let lastPayload: string | null = null;
    let currentData: string[] = [];

    for (const line of lines) {
      if (line.startsWith("data:")) {
        currentData.push(line.slice(5).trimStart());
      } else if (line === "" && currentData.length > 0) {
        const joined = currentData.join("\n").trim();
        if (joined && joined !== "[DONE]") {
          lastPayload = joined;
        }
        currentData = [];
      }
    }
    if (currentData.length > 0) {
      const joined = currentData.join("\n").trim();
      if (joined && joined !== "[DONE]") {
        lastPayload = joined;
      }
    }
    if (!lastPayload) return null;
    return JSON.parse(lastPayload) as JsonRpcResponse;
  }

  return JSON.parse(trimmed) as JsonRpcResponse;
}

function isConnectionError(err: unknown): boolean {
  if (err instanceof WaveXmlConnectionError) return true;
  if (!(err instanceof Error)) return false;
  const code = (err as NodeJS.ErrnoException).code;
  return typeof code === "string" && CONNECTION_ERROR_CODES.has(code);
}

export class WaveXmlClient {
  public readonly endpoint: string;
  private readonly url: URL;
  private readonly probeTimeoutMs: number;
  private readonly callTimeoutMs: number;
  private readonly clientVersion: string;
  private sessionId: string | null = null;
  private sessionPromise: Promise<void> | null = null;
  private nextId = 1;

  constructor(options: WaveXmlClientOptions = {}) {
    const rawEndpoint =
      options.endpoint?.trim() ||
      process.env.WAVEXML_MCP_URL?.trim() ||
      DEFAULT_ENDPOINT;
    this.url = validateEndpoint(rawEndpoint);
    this.endpoint = this.url.toString();
    this.probeTimeoutMs =
      options.probeTimeoutMs !== undefined && options.probeTimeoutMs > 0
        ? options.probeTimeoutMs
        : parsePositiveInt(
            process.env.WAVEXML_MCP_PROBE_TIMEOUT_MS,
            DEFAULT_PROBE_TIMEOUT_MS
          );
    this.callTimeoutMs =
      options.callTimeoutMs !== undefined && options.callTimeoutMs > 0
        ? options.callTimeoutMs
        : parsePositiveInt(
            process.env.WAVEXML_MCP_TIMEOUT_MS,
            DEFAULT_CALL_TIMEOUT_MS
          );
    this.clientVersion = options.clientVersion ?? "2.0.6";
  }

  private post(payload: Record<string, unknown>, timeoutMs: number): Promise<HttpPostResult> {
    const body = Buffer.from(JSON.stringify(payload), "utf8");
    const transport = this.url.protocol === "https:" ? https : http;
    const headers: http.OutgoingHttpHeaders = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      // Explicit Content-Length is required: WaveXML rejects Transfer-Encoding: chunked with HTTP 411.
      "Content-Length": String(body.length),
    };
    if (this.sessionId) {
      headers["Mcp-Session-Id"] = this.sessionId;
    }

    return new Promise<HttpPostResult>((resolve, reject) => {
      let settled = false;
      const fail = (err: unknown) => {
        if (settled) return;
        settled = true;
        if (isConnectionError(err)) {
          this.sessionId = null;
          reject(
            new WaveXmlConnectionError(
              this.endpoint,
              `Could not reach WaveXML at ${this.endpoint}: ${err instanceof Error ? err.message : String(err)}`,
              { cause: err }
            )
          );
        } else {
          reject(err);
        }
      };

      const req = transport.request(
        this.url,
        {
          method: "POST",
          headers,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("error", fail);
          res.on("end", () => {
            if (settled) return;
            settled = true;
            resolve({
              statusCode: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks).toString("utf8"),
            });
          });
        }
      );

      req.setTimeout(timeoutMs, () => {
        const timeoutErr = new Error(`Timed out after ${timeoutMs}ms`) as NodeJS.ErrnoException;
        timeoutErr.code = "ETIMEDOUT";
        req.destroy(timeoutErr);
      });
      req.on("error", fail);
      req.write(body);
      req.end();
    });
  }

  private async ensureSession(): Promise<void> {
    if (this.sessionId) return;
    if (this.sessionPromise) {
      await this.sessionPromise;
      return;
    }

    const promise = (async () => {
      const id = this.nextId++;
      const res = await this.post(
        {
          jsonrpc: "2.0",
          id,
          method: "initialize",
          params: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: {
              name: "wavexml-mcp",
              version: this.clientVersion,
            },
          },
        },
        this.probeTimeoutMs
      );

      if (res.statusCode < 200 || res.statusCode >= 300) {
        throw new WaveXmlRpcError(
          -32603,
          `WaveXML initialize failed with HTTP ${res.statusCode}${res.body ? `: ${res.body.slice(0, 300)}` : ""}`
        );
      }

      const rawSession = res.headers["mcp-session-id"];
      const sessionHeader = Array.isArray(rawSession) ? rawSession[0] : rawSession;
      if (typeof sessionHeader === "string" && sessionHeader.trim().length > 0) {
        this.sessionId = sessionHeader.trim();
      }

      let parsed: JsonRpcResponse | null = null;
      try {
        parsed = parseRpcBody(res.body, res.headers["content-type"]);
      } catch (err) {
        throw new WaveXmlRpcError(
          -32700,
          `Invalid JSON returned by WaveXML during initialize: ${err instanceof Error ? err.message : String(err)}`
        );
      }
      if (parsed?.error) {
        throw new WaveXmlRpcError(parsed.error.code, parsed.error.message, parsed.error.data);
      }

      // Send initialized notification (202 Accepted expected; ignore non-fatal errors on shutdown/older servers).
      try {
        await this.post(
          {
            jsonrpc: "2.0",
            method: "notifications/initialized",
          },
          this.probeTimeoutMs
        );
      } catch (err) {
        if (err instanceof WaveXmlConnectionError) throw err;
      }
    })();

    this.sessionPromise = promise;
    try {
      await promise;
    } finally {
      this.sessionPromise = null;
    }
  }

  private async request<T>(
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number
  ): Promise<T> {
    await this.ensureSession();
    const id = this.nextId++;
    const res = await this.post(
      {
        jsonrpc: "2.0",
        id,
        method,
        params,
      },
      timeoutMs
    );

    if (res.statusCode === 202) {
      return {} as T;
    }

    let parsed: JsonRpcResponse | null = null;
    if (res.body.trim().length > 0) {
      try {
        parsed = parseRpcBody(res.body, res.headers["content-type"]);
      } catch (err) {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          throw new WaveXmlRpcError(
            -32603,
            `WaveXML returned HTTP ${res.statusCode}: ${res.body.slice(0, 300)}`
          );
        }
        throw new WaveXmlRpcError(
          -32700,
          `Invalid JSON returned by WaveXML for ${method}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    if (parsed?.error) {
      throw new WaveXmlRpcError(parsed.error.code, parsed.error.message, parsed.error.data);
    }

    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw new WaveXmlRpcError(
        -32603,
        `WaveXML returned HTTP ${res.statusCode} for ${method}`
      );
    }

    if (!parsed || !("result" in parsed)) {
      throw new WaveXmlRpcError(-32603, `WaveXML returned an empty result for ${method}`);
    }

    return parsed.result as T;
  }

  async listTools(): Promise<{ tools: unknown[] }> {
    return this.request<{ tools: unknown[] }>("tools/list", {}, this.probeTimeoutMs);
  }

  async listPrompts(): Promise<{ prompts: unknown[] }> {
    return this.request<{ prompts: unknown[] }>("prompts/list", {}, this.probeTimeoutMs);
  }

  async getPrompt(name: string, args: Record<string, string> = {}): Promise<unknown> {
    return this.request<unknown>("prompts/get", { name, arguments: args }, this.probeTimeoutMs);
  }

  async listResources(): Promise<{ resources: unknown[] }> {
    return this.request<{ resources: unknown[] }>("resources/list", {}, this.probeTimeoutMs);
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
    return this.request<unknown>("tools/call", { name, arguments: args }, this.callTimeoutMs);
  }
}
