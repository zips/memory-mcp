import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createServer } from "../src/server.ts";
import { MAX_TEXT, Store } from "../src/store.ts";

/** A store in a throwaway folder, with a clock that moves forward one minute per call. */
function store(t: TestContext): Store {
  const dir = mkdtempSync(join(tmpdir(), "memory-mcp-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let minute = 0;
  return new Store(join(dir, "nested", "memories.jsonl"), () => new Date(Date.UTC(2026, 11, 16, 9, minute++)));
}

test("remembers, lists newest first and survives a restart", (t) => {
  const s = store(t);
  const first = s.add("  The API runs on port 8080 in development.  ", ["Acme", "ports", "acme"]);
  s.add("Dana prefers tabs over spaces.", ["preference"]);
  assert.equal(first.duplicate, false);
  assert.match(first.memory.id, /^[0-9a-f]{8}$/);
  assert.deepEqual(first.memory.tags, ["acme", "ports"]);
  assert.equal(first.memory.text, "The API runs on port 8080 in development.");
  assert.equal(first.memory.created, "2026-12-16T09:00:00.000Z");

  const reopened = new Store(s.file);
  assert.deepEqual(reopened.list().map((m) => m.text), ["Dana prefers tabs over spaces.", "The API runs on port 8080 in development."]);
  assert.deepEqual(reopened.list({ tag: "ACME" }).map((m) => m.id), [first.memory.id]);
  assert.equal(reopened.list({ limit: 1 }).length, 1);
});

test("the same fact is not stored twice", (t) => {
  const s = store(t);
  const a = s.add("Deploys happen on Tuesdays.");
  const b = s.add("deploys happen on tuesdays.  ");
  assert.equal(b.duplicate, true);
  assert.equal(b.memory.id, a.memory.id);
  assert.equal(s.all().length, 1);
});

test("empty and oversized memories are refused", (t) => {
  const s = store(t);
  assert.throws(() => s.add("   "), /nothing to remember/);
  assert.throws(() => s.add("x".repeat(MAX_TEXT + 1)), /at most 2000 characters/);
  assert.equal(s.all().length, 0);
});

test("search ranks the most relevant memory first", (t) => {
  const s = store(t);
  s.add("The staging database is Postgres 16, hosted on Neon.", ["acme"]);
  s.add("Production deploys go through GitHub Actions and need a green test run before the deploy job starts, which usually takes about ten minutes from push to live.", ["acme"]);
  s.add("Never deploy on Fridays.", ["acme", "rule"]);
  s.add("Dana prefers tabs over spaces.", ["preference"]);

  assert.equal(s.search("which database do we use for staging?")[0]?.text, "The staging database is Postgres 16, hosted on Neon.");
  // Both mention deploys; the short memory that is all about it wins over the long one.
  assert.deepEqual(s.search("deploy").map((m) => m.text.slice(0, 5)), ["Never", "Produ"]);
  assert.equal(s.search("tabs", { tag: "acme" }).length, 0);
  assert.equal(s.search("rule")[0]?.text, "Never deploy on Fridays.", "tags are searchable");
  assert.equal(s.search("database deploy acme", { limit: 2 }).length, 2);
  assert.deepEqual(s.search("kubernetes"), []);
  assert.deepEqual(s.search("?!"), []);
  assert.ok(s.search("Postgres").every((m) => m.score > 0));
});

test("forgetting removes one memory and leaves the rest", (t) => {
  const s = store(t);
  const a = s.add("first").memory;
  const b = s.add("second").memory;
  assert.equal(s.remove("nope"), null);
  assert.equal(s.remove(a.id)?.text, "first");
  assert.deepEqual(s.all().map((m) => m.id), [b.id]);
  assert.equal(readFileSync(s.file, "utf8").trim().split("\n").length, 1);
});

test("a damaged line is skipped and the file is private to the user", (t) => {
  const s = store(t);
  s.add("kept");
  writeFileSync(s.file, readFileSync(s.file, "utf8") + "this is not json\n{\"id\": 5}\n\n");
  s.add("also kept");
  assert.deepEqual(s.all().map((m) => m.text), ["kept", "also kept"]);
  assert.equal(new Store(join(tmpdir(), "memory-mcp-does-not-exist", "x.jsonl")).all().length, 0);
  if (process.platform !== "win32") assert.equal(statSync(s.file).mode & 0o077, 0);
});

test("an MCP client can remember, recall, list and forget", async (t) => {
  const client = new Client({ name: "test", version: "0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([createServer(store(t)).connect(serverSide), client.connect(clientSide)]);
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    const text = result.content[0]?.text ?? "";
    return { error: result.isError === true, text, data: result.isError ? null : JSON.parse(text) };
  };

  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), ["forget", "list_memories", "recall", "remember"]);
  assert.equal(tools.find((tool) => tool.name === "forget")?.annotations?.destructiveHint, true);
  assert.equal(tools.find((tool) => tool.name === "recall")?.annotations?.readOnlyHint, true);

  const saved = await call("remember", { text: "The client's brand colour is #0B6BCB.", tags: ["acme"] });
  assert.equal(saved.data.saved, true);
  assert.equal((await call("remember", { text: "The client's brand colour is #0B6BCB." })).data.saved, false);
  assert.equal((await call("remember", { text: " " })).error, true);

  const found = await call("recall", { query: "brand colour" });
  assert.equal(found.data.matches[0].id, saved.data.memory.id);
  assert.equal((await call("list_memories", {})).data.total, 1);

  assert.equal((await call("forget", { id: saved.data.memory.id })).data.forgotten.id, saved.data.memory.id);
  const again = await call("forget", { id: saved.data.memory.id });
  assert.ok(again.error && /no memory with id/.test(again.text));
  assert.deepEqual((await call("recall", { query: "brand colour" })).data.matches, []);
  await client.close();
});
