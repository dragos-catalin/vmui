import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { resolveBuildCommit } from "./build-commit";

// A6 in docs/legal/LAWYER-CHECKLIST.md: VATRA_COMMIT was read by src/lib/legal/config.ts but set
// nowhere, so /licenses always said "not recorded". These cover the resolver; the last test is the
// wiring guard, because a correct resolver nothing calls would fix nothing.

// Vitest runs this as ESM, where __dirname does not exist.
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

describe("resolveBuildCommit", () => {
  it("takes an explicit VATRA_COMMIT first", () => {
    expect(resolveBuildCommit({ VATRA_COMMIT: "deadbeef", GITHUB_SHA: "aaaa" }, () => "bbbb")).toBe("deadbeef");
  });

  it("falls back to the CI provider's variable", () => {
    expect(resolveBuildCommit({ GITHUB_SHA: "cafe1234" }, () => "bbbb")).toBe("cafe1234");
    expect(resolveBuildCommit({ VERCEL_GIT_COMMIT_SHA: "feed5678" }, () => "bbbb")).toBe("feed5678");
  });

  it("falls back to the local repository when no variable is set", () => {
    expect(resolveBuildCommit({}, () => "1234567890abcdef")).toBe("1234567890abcdef");
  });

  it("ignores blank values instead of baking an empty string", () => {
    expect(resolveBuildCommit({ VATRA_COMMIT: "   ", GITHUB_SHA: "" }, () => null)).toBe(null);
  });

  it("answers null when nothing can answer (a tarball, a container context, no git)", () => {
    expect(resolveBuildCommit({}, () => null)).toBe(null);
    expect(
      resolveBuildCommit({}, () => {
        throw new Error("git: command not found");
      }),
    ).toBe(null);
  });
});

describe("the build wires it in", () => {
  it("next.config.ts injects VATRA_COMMIT through the env block", () => {
    const config = readFileSync(join(REPO_ROOT, "next.config.ts"), "utf8");
    // Three anchors, each of which the wiring actually needs: the import, the call that resolves it,
    // and the env entry that hands it to the page. Dropping any one of them leaves /licenses blank.
    expect(config).toMatch(/import\s*\{[^}]*resolveBuildCommit[^}]*\}/);
    expect(config).toMatch(/const buildCommit = resolveBuildCommit\(/);
    expect(config).toMatch(/VATRA_COMMIT:\s*buildCommit/);
  });
});
