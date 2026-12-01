import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { composeText, computeDiff } from "../src/index.ts";

interface Fixture {
  name: string;
  before: string;
  after: string;
  expected_changes: Array<{ type: string; old: string; new: string }>;
  why: string;
}

const fixtures = JSON.parse(
  readFileSync(fileURLToPath(new URL("./fixtures/diff.json", import.meta.url)), "utf8"),
) as Fixture[];

describe("diff fixtures (diff.json)", () => {
  it("has at least 30 cases", () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(30);
  });

  for (const fixture of fixtures) {
    it(fixture.name, () => {
      const result = computeDiff(fixture.before, fixture.after);
      const got = result.changes.map((c) => ({ type: c.type, old: c.before, new: c.after }));
      expect(got).toEqual(fixture.expected_changes);
      expect(result.identical).toBe(fixture.expected_changes.length === 0);
      expect(composeText(fixture.before, result.changes, {}, "accept")).toBe(fixture.after);
      expect(composeText(fixture.before, result.changes, {}, "reject")).toBe(fixture.before);
    });
  }
});
