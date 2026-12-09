import { describe, expect, it } from "vitest";
import { coverId, findBundle } from "../src/lib/bundle";
import { detectPaper } from "../src/lib/detect";

const licence = "© International Baccalaureate Organization 2023\nAll rights reserved. No part of this product may be reproduced without the prior written permission from the IB.";
const cover = (ref: string, date: string, title = "English A: language and literature – Higher and standard level – Paper 2") =>
  `${ref}\n2 pages/páginas\n${date}\nZone A morning\n1 h 45 m\n${title}\nInstructions to candidates\nAnswer one question.`;
const qs = (ref: string) => `– 2 –\n${ref}\n1. First question\n2. Second question`;

describe("findBundle", () => {
  it("cuts a merged file at each cover, keeping the licence page with its paper", () => {
    const pages = [licence, cover("8823 – 2015", "7 November 2023"), qs("8823 – 2015"), licence, cover("8823 – 2018", "7 November 2023"), qs("8823 – 2018"), cover("2224 – 2021", "10 May 2024"), qs("2224 – 2021"), "Turn over"];
    expect(findBundle(pages)).toEqual([
      { start: 1, end: 3, ref: "8823-2015" },
      { start: 4, end: 6, ref: "8823-2018" },
      { start: 7, end: 9, ref: "2224-2021" },
    ]);
  });
  it("knows the 2026 covers, which say students instead of candidates", () => {
    const c26 = (ref: string) => cover(ref, "8 May 2026 / 8 mai 2026").replace("candidates", "students");
    expect(findBundle([licence, c26("2226 – 0733"), qs("2226 – 0733"), licence, c26("2226 – 0736"), qs("2226 – 0736")]).map((p) => [p.start, p.ref])).toEqual([[1, "2226-0733"], [4, "2226-0736"]]);
    expect(detectPaper("", c26("2226 – 0733"))).toMatchObject({ year: 2026, session: "May", level: "HL/SL", paperNumber: 2, kind: "paper" });
  });
  it("splits a paper from its markscheme", () => {
    const ms = "8823 – 2015M\nMarking notes\nRemarques pour la notation\nNovember / Novembre / Noviembre de 2023\n5 pages/páginas";
    expect(findBundle([cover("8823 – 2015", "7 November 2023"), qs("8823 – 2015"), ms, "– 2 –\n8823 – 2015M\nnotes"]).map((p) => p.ref)).toEqual(["8823-2015", "8823-2015M"]);
    const coded = (c: string) => `${c}\nMarkscheme\nMay 2023\nBusiness management\nPaper 2\n18 pages`;
    expect(findBundle([coded("M23/3/BUSMT/HP2/ENG/TZ1/XX/M"), "– 2 –\nM23/3/BUSMT/HP2/ENG/TZ1/XX/M\nMarkscheme notes May 2023", coded("M23/3/BUSMT/HP2/ENG/TZ2/XX/M")])).toHaveLength(2);
  });
  it("leaves normal single papers alone", () => {
    expect(findBundle([licence, cover("8823 – 2015", "7 November 2023"), qs("8823 – 2015")])).toHaveLength(1);
    // The same cover twice (e.g. an answer sheet), a text booklet and a page that mentions other exams are not new papers.
    expect(findBundle([cover("8823 – 2015", "7 November 2023"), qs("8823 – 2015"), cover("8823 – 2015", "7 November 2023")])).toHaveLength(1);
    expect(findBundle([cover("2224 – 2300", "10 May 2024"), cover("2224 – 2301", "10 May 2024", "Spanish B – Paper 2 – Text booklet")])).toHaveLength(1);
    expect(findBundle(["scan", "1. Question", "In May 2022 the firm changed its paper 1 supplier"]).length).toBeLessThan(2);
    expect(coverId(qs("8823 – 2015"))).toBeNull();
  });
  it("reads each part's details from its own cover", () => {
    expect(detectPaper("", cover("8823 – 2015", "7 November 2023"))).toMatchObject({ subject: "english-a-ll", level: "HL/SL", year: 2023, session: "November", paperNumber: 2, kind: "paper" });
  });
});
