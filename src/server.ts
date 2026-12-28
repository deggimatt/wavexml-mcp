import { readFileSync } from "node:fs";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  type CallToolResult,
  type GetPromptResult,
  type ListPromptsResult,
  type ListResourcesResult,
  type ListToolsResult,
  type Prompt,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import {
  WaveXmlClient,
  WaveXmlConnectionError,
  WaveXmlRpcError,
  type WaveXmlClientOptions,
} from "./client.js";

interface Catalog {
  appVersion: string;
  tools: Tool[];
  prompts: Prompt[];
}

export const SERVER_NAME = "wavexml-mcp";
export const SERVER_VERSION = "2.0.6";

export const SERVER_INSTRUCTIONS = [
  "wavexml-mcp is the official stdio-to-HTTP MCP bridge for the local WaveXML desktop app (default endpoint http://127.0.0.1:47390/mcp).",
  "WaveXML provides 50 local tools for multi-camera waveform audio sync, local Whisper large-v3-turbo transcription and caption export (.srt/.vtt/titles), camera motion and quality analysis, beat and reaction detection, filler/retake detection, and editable timeline writing (FCPXML, FCP7 XML, OTIO) for DaVinci Resolve, Adobe Premiere Pro, and Final Cut Pro.",
  "When WaveXML is open, start with get_guide(\"start\") for the recommended editing workflow and call get_open_timeline to check whether the user already has a timeline or synced shoot open.",
  "To execute tools, the WaveXML desktop app (macOS or Windows) must be running locally. Download: https://wavexml.com/ai",
].join(" ");

export function loadCatalog(): Catalog {
  const raw = readFileSync(new URL("./catalog.json", import.meta.url), "utf8");
  return JSON.parse(raw) as Catalog;
}

function offlineToolMessage(endpoint: string): string {
  return (
    `Could not reach the local WaveXML desktop app at ${endpoint}. ` +
    "Open WaveXML (macOS or Windows) and try again, or set WAVEXML_MCP_URL " +
    "if it listens on another local address. Download WaveXML: https://wavexml.com/ai"
  );
}

export function createWaveXmlServer(options: WaveXmlClientOptions = {}): Server {
  const catalog = loadCatalog();
  const client = new WaveXmlClient({
    clientVersion: SERVER_VERSION,
    ...options,
  });

  const server = new Server(
    {
      name: SERVER_NAME,
      version: SERVER_VERSION,
    },
    {
      capabilities: {
        tools: { listChanged: false },
        prompts: { listChanged: false },
        resources: { listChanged: false },
      },
      instructions: SERVER_INSTRUCTIONS,
    }
  );

  server.setRequestHandler(ListToolsRequestSchema, async (): Promise<ListToolsResult> => {
    try {
      const result = await client.listTools();
      if (Array.isArray(result.tools)) {
        return { tools: result.tools as Tool[] };
      }
    } catch (err) {
      if (!(err instanceof WaveXmlConnectionError)) {
        throw err;
      }
    }
    return { tools: catalog.tools };
  });

  server.setRequestHandler(ListPromptsRequestSchema, async (): Promise<ListPromptsResult> => {
    try {
      const result = await client.listPrompts();
      if (Array.isArray(result.prompts)) {
        return { prompts: result.prompts as Prompt[] };
      }
    } catch (err) {
      if (!(err instanceof WaveXmlConnectionError)) {
        throw err;
      }
    }
    return { prompts: catalog.prompts };
  });

  server.setRequestHandler(GetPromptRequestSchema, async (request): Promise<GetPromptResult> => {
    const { name, arguments: rawArgs } = request.params;
    const args: Record<string, string> = {};
    if (rawArgs && typeof rawArgs === "object") {
      for (const [key, value] of Object.entries(rawArgs)) {
        if (typeof value === "string") {
          args[key] = value;
        }
      }
    }

    try {
      return (await client.getPrompt(name, args)) as GetPromptResult;
    } catch (err) {
      if (err instanceof WaveXmlRpcError) {
        throw new McpError(
          err.code === -32602 ? ErrorCode.InvalidParams : ErrorCode.InternalError,
          err.message
        );
      }
      if (!(err instanceof WaveXmlConnectionError)) {
        throw err;
      }
    }

    if (name !== "edit") {
      throw new McpError(
        ErrorCode.InvalidParams,
        `Unknown prompt "${name}". Available prompt: "edit".`
      );
    }

    const what = args.what?.trim() || "the footage";
    const footage = args.footage?.trim();
    const text = footage
      ? `Edit ${what} using WaveXML with the footage at "${footage}". Start by calling get_guide("start") and get_open_timeline.`
      : `Edit ${what} using WaveXML. Start by calling get_guide("start") and get_open_timeline.`;

    return {
      description: "Edit with WaveXML",
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text,
          },
        },
      ],
    };
  });

  server.setRequestHandler(ListResourcesRequestSchema, async (): Promise<ListResourcesResult> => {
    try {
      const result = await client.listResources();
      if (Array.isArray(result.resources)) {
        return { resources: result.resources as ListResourcesResult["resources"] };
      }
    } catch (err) {
      if (!(err instanceof WaveXmlConnectionError)) {
        throw err;
      }
    }
    return { resources: [] };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
    const { name, arguments: args } = request.params;
    try {
      return (await client.callTool(
        name,
        args && typeof args === "object" ? args : {}
      )) as CallToolResult;
    } catch (err) {
      if (err instanceof WaveXmlConnectionError) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: offlineToolMessage(client.endpoint),
            },
          ],
        };
      }
      if (err instanceof WaveXmlRpcError) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: err.message,
            },
          ],
        };
      }
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: err instanceof Error ? err.message : String(err),
          },
        ],
      };
    }
  });

  return server;
}
