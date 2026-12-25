import { describe, expect, it } from "vitest";
import { assessFill } from "../browser/assessFill";

const ok = { fieldId: "a", status: "ok" } as const;

describe("public QA verdicts", () => {
  it("requires one verified result per selected field", () => {
    expect(assessFill("preview-ready", ["a"], [ok], false, false)).toMatchObject({ status: "pass", verified: 1 });
    for (const results of [null, [], [ok], [ok, ok], [ok, { fieldId: "b", status: "cleared" } as const]]) {
      expect(assessFill("preview-ready", ["a", "b"], results, false, false).status).toBe("fail");
    }
  });

  it("distinguishes safe abstentions from missing requests and broken previews", () => {
    expect(assessFill("safe-partial", [], [], false, false).status).toBe("partial");
    expect(assessFill("no-fillable-fields", [], [], false, false).status).toBe("partial");
    for (const readiness of ["no-profile", "preview-ready", "no-readable-document", undefined] as const) {
      expect(assessFill(readiness, [], [], false, false).status).toBe("fail");
    }
  });

  it("fails navigation and submission even when the page kept a value", () => {
    expect(assessFill("preview-ready", ["a"], [ok], false, true).status).toBe("fail");
    expect(assessFill("preview-ready", ["a"], [ok], true, false).status).toBe("fail");
  });
});
