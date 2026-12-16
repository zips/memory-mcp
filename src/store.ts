/**
 * The memory store: a JSON Lines file, one memory per line.
 *
 * The file is read on every call instead of being cached, so several agents
 * can share it, and a person can edit it by hand between calls.
 */

import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface Memory {
  id: string;
  text: string;
  tags: string[];
  /** When it was saved, as an ISO 8601 timestamp. */
  created: string;
}

export interface Found extends Memory {
  /** Higher means a closer match. Only comparable within one search. */
  score: number;
}

export const MAX_TEXT = 2000;
export const MAX_MEMORIES = 5000;

const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const cleanTags = (tags: string[]): string[] => [...new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean))].sort();

export class Store {
  readonly file: string;
  private readonly now: () => Date;

  constructor(file: string, now: () => Date = () => new Date()) {
    this.file = file;
    this.now = now;
  }

  /** Every memory, oldest first. Lines that are not valid memories are skipped, not fatal. */
  all(): Memory[] {
    if (!existsSync(this.file)) return [];
    const out: Memory[] = [];
    for (const line of readFileSync(this.file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const m = JSON.parse(line) as Partial<Memory>;
        if (typeof m.id === "string" && typeof m.text === "string") {
          out.push({ id: m.id, text: m.text, tags: Array.isArray(m.tags) ? m.tags.map(String) : [], created: typeof m.created === "string" ? m.created : "" });
        }
      } catch {
        // A damaged line should not take the rest of the memory with it.
      }
    }
    return out;
  }

  /** Save one memory. Saving text that is already stored returns the existing memory instead of a copy. */
  add(text: string, tags: string[] = []): { memory: Memory; duplicate: boolean } {
    const trimmed = text.trim();
    if (!trimmed) throw new Error("there is nothing to remember: the text is empty");
    if (trimmed.length > MAX_TEXT) throw new Error(`a memory can be at most ${MAX_TEXT} characters; this one is ${trimmed.length}. Save the key fact, not the whole document`);
    const existing = this.all();
    const same = existing.find((m) => m.text.trim().toLowerCase() === trimmed.toLowerCase());
    if (same) return { memory: same, duplicate: true };
    if (existing.length >= MAX_MEMORIES) throw new Error(`the store is full (${MAX_MEMORIES} memories); forget some first`);
    const memory: Memory = { id: randomBytes(4).toString("hex"), text: trimmed, tags: cleanTags(tags), created: this.now().toISOString() };
    mkdirSync(dirname(this.file), { recursive: true });
    appendFileSync(this.file, JSON.stringify(memory) + "\n", { encoding: "utf8", mode: 0o600 });
    return { memory, duplicate: false };
  }

  /** Delete one memory by id. Returns it, or null if there is no such id. */
  remove(id: string): Memory | null {
    const memories = this.all();
    const target = memories.find((m) => m.id === id.trim());
    if (!target) return null;
    // Write the new file beside the old one and swap them, so a crash cannot leave half a file.
    const temporary = `${this.file}.tmp`;
    writeFileSync(temporary, memories.filter((m) => m !== target).map((m) => JSON.stringify(m) + "\n").join(""), { encoding: "utf8", mode: 0o600 });
    renameSync(temporary, this.file);
    return target;
  }

  /** The newest memories first, optionally only those with one tag. */
  list(options: { tag?: string; limit?: number } = {}): Memory[] {
    const tag = options.tag?.trim().toLowerCase();
    const matching = this.all().filter((m) => !tag || m.tags.includes(tag));
    return matching.reverse().slice(0, options.limit ?? 20);
  }

  /**
   * Find the memories that best match a query, best first.
   *
   * Ranking is BM25 over words: rare words count for more, and a short
   * memory that is all about the query beats a long one that mentions it.
   */
  search(query: string, options: { tag?: string; limit?: number } = {}): Found[] {
    const tag = options.tag?.trim().toLowerCase();
    const memories = this.all().filter((m) => !tag || m.tags.includes(tag));
    const terms = [...new Set(words(query))];
    if (!terms.length || !memories.length) return [];
    const docs = memories.map((m) => words(`${m.text} ${m.tags.join(" ")}`));
    const average = docs.reduce((sum, d) => sum + d.length, 0) / docs.length;
    const containing = new Map(terms.map((t) => [t, docs.filter((d) => d.includes(t)).length]));
    const scored = memories.map((memory, i) => {
      const doc = docs[i] ?? [];
      let score = 0;
      for (const term of terms) {
        const frequency = doc.filter((w) => w === term).length;
        if (!frequency) continue;
        const n = containing.get(term) ?? 0;
        const rarity = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5));
        score += (rarity * frequency * 2.5) / (frequency + 1.5 * (0.25 + (0.75 * doc.length) / average));
      }
      return { ...memory, score: Math.round(score * 1000) / 1000 };
    });
    return scored
      .filter((m) => m.score > 0)
      .sort((a, b) => b.score - a.score || b.created.localeCompare(a.created))
      .slice(0, options.limit ?? 5);
  }
}
