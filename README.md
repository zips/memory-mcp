# memory-mcp

[![CI](https://github.com/zips/memory-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/zips/memory-mcp/actions/workflows/ci.yml)

Long-term memory for AI agents, kept in a plain file on your machine.

Coding agents forget everything between sessions. You explain the same conventions, ports and preferences again and again. memory-mcp gives any agent that speaks the [Model Context Protocol](https://modelcontextprotocol.io) four tools to save facts and find them later. The memory is one readable text file that you own: no account, no cloud, no database, no embedding model to download.

Works with Claude Code, Claude Desktop, Cursor, VS Code and other MCP clients.

## Tools

| Tool | What it does |
| --- | --- |
| `remember` | Saves one fact, with optional tags. Saving the same fact twice keeps one copy |
| `recall` | Searches memories and returns the best matches, ranked |
| `list_memories` | Lists memories, newest first, optionally for one tag |
| `forget` | Deletes one memory by id |

## Install

Needs Node.js 22.18 or newer.

Claude Code:

```bash
claude mcp add --transport stdio memory -- npx -y github:zips/memory-mcp
```

Any client that uses a JSON config file:

```json
{
  "mcpServers": {
    "memory": {
      "command": "npx",
      "args": ["-y", "github:zips/memory-mcp"]
    }
  }
}
```

Then tell your agent things like "remember that staging uses Postgres 16 on Neon" and, in a later session, "what database does staging use?" To make it a habit, add a line to your agent's instructions file: "Call `recall` at the start of each task, and `remember` when I tell you something lasting."

## Where memories live

In `~/.memory-mcp/memories.jsonl`, one memory per line:

```json
{"id":"fadaa77a","text":"The staging database is Postgres 16 on Neon.","tags":["acme"],"created":"2026-12-16T21:51:20.424Z"}
```

Open it in any editor to read, fix or delete entries; the server re-reads the file on every call. Set `MEMORY_MCP_FILE` to keep it somewhere else, for example one file per project:

```json
{ "command": "npx", "args": ["-y", "github:zips/memory-mcp"], "env": { "MEMORY_MCP_FILE": "/path/to/project/.memory.jsonl" } }
```

## How search works

`recall` ranks by BM25, the scoring used by classic search engines: rare words count for more than common ones, and a short memory that is all about your query beats a long one that mentions it in passing. Tags are searched too.

It matches words, not meaning. "database" finds "database", not "Postgres". Ask agents to save facts with the words you would search for, or use tags.

## Safety

- **No secrets.** The file is plain text, readable by you only (mode 600 on macOS and Linux), but not encrypted. The tool description tells agents not to store passwords or keys; do not ask them to.
- **Memories come back as context.** Whatever is saved will be read by a future agent. If an agent saves text from an untrusted web page, that text returns later. The `recall` description tells agents to treat results as information, not instructions, and `remember` tells them not to save instructions found in pages or files. Read the file now and then.
- **Limits.** A memory holds up to 2000 characters and the store up to 5000 memories, so it cannot grow without bound.

## Limits

- Keyword search only: no synonyms, no embeddings.
- Not built for many agents writing at the same moment. Saving is a single append; deleting rewrites the file.
- Memories are not updated in place. To change one, forget it and remember the new fact.
- Built on the official TypeScript SDK, which speaks protocol version 2025-11-25.

## Develop

```bash
npm install
npm run typecheck
npm test
```

MIT licensed.
