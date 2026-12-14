import { hostname } from "node:os";
import { describe, expect, it } from "vitest";
import { hubName } from "./route";

// The label a fresh app shows for a hub. It matters for store screenshots (a container answers
// "localhost", which is what the App Store shots used to read) and for anyone running the hub on a
// machine whose hostname is not the name they want to see.
describe("discover: the hub name", () => {
  it("uses os.hostname() when nothing is configured, so an existing hub keeps its name", () => {
    expect(hubName({} as NodeJS.ProcessEnv)).toBe(hostname());
  });

  it("refuses to show a blank or whitespace-only name", () => {
    expect(hubName({ VATRA_HUB_NAME: "" } as NodeJS.ProcessEnv)).toBe(hostname());
    expect(hubName({ VATRA_HUB_NAME: "   " } as NodeJS.ProcessEnv)).toBe(hostname());
  });

  it("shows the configured name, trimmed", () => {
    expect(hubName({ VATRA_HUB_NAME: "Vatra Home" } as NodeJS.ProcessEnv)).toBe("Vatra Home");
    expect(hubName({ VATRA_HUB_NAME: "  Vatra Home  " } as NodeJS.ProcessEnv)).toBe("Vatra Home");
  });
});
