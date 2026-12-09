import { describe, expect, it } from "vitest";
import { expectsMarkscheme, groupByPaper } from "../src/lib/courses";

describe("groupByPaper", () => {
  it("splits a subject into its papers, in order, unknown last", () => {
    const f = (paper_number: number | null, paper_part: string | null = null) => ({ paper_number, paper_part });
    const g = groupByPaper([f(2), f(null), f(1, "B"), f(1, "A"), f(2)]);
    expect(g.map(([k, v]) => `${k}:${v.length}`)).toEqual(["Paper 1A:1", "Paper 1B:1", "Paper 2:2", "Paper ?:1"]);
  });
});

import { detectPaper } from "../src/lib/detect";
describe("English Paper 2 files", () => {
  it("are sorted from their file names, paper and markscheme alike", () => {
    expect(detectPaper("English_A_Language_and_literature_paper_2_TZ1_HLSL (1).pdf")).toMatchObject({ subject: "english-a-ll", paperNumber: 2, level: "HL/SL", timezone: "TZ1", kind: "paper" });
    expect(detectPaper("English_A_Language_and_literature_paper_2_TZ1_HLSL_markscheme.pdf")).toMatchObject({ paperNumber: 2, level: "HL/SL", kind: "markscheme" });
  });
});

describe("expectsMarkscheme", () => {
  it("is false only for English Paper 2", () => {
    expect(expectsMarkscheme({ subject: "english-a-ll", paper_number: 2 })).toBe(false);
    expect(expectsMarkscheme({ subject: "english-a-ll", paper_number: 1 })).toBe(true);
    expect(expectsMarkscheme({ subject: "business", paper_number: 2 })).toBe(true);
  });
});
