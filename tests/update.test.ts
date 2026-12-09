import { describe, expect, it } from "vitest";
import { mainScript } from "../src/update";

describe("new version check", () => {
  it("reads the version from the built page or a script address", () => {
    expect(mainScript('<link href="/ib-paper-finder/assets/ui-BrYhAXbp.js"><script type="module" src="/ib-paper-finder/assets/main-sbCUX_o-N.js">')).toBe("main-sbCUX_o-N.js");
    expect(mainScript("https://x.github.io/ib-paper-finder/assets/main-AAA.js")).toBe("main-AAA.js");
    expect(mainScript("<h1>404</h1>")).toBeNull();
  });
});
