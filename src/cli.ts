#!/usr/bin/env node
// Starts the server on standard input and output, which is how MCP clients launch local servers.
import { homedir } from "node:os";
import { join } from "node:path";

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { createServer } from "./server.ts";
import { Store } from "./store.ts";

const file = process.env.MEMORY_MCP_FILE || join(homedir(), ".memory-mcp", "memories.jsonl");

await createServer(new Store(file)).connect(new StdioServerTransport());
