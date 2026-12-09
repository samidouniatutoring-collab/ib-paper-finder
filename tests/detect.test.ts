import { describe, expect, it } from "vitest";
import { detectPaperCode, detectPaper, withoutLicencePages, bestMatch, caseStudyFor, sameExam } from "../src/lib/detect";

describe("detectPaper", () => {
  it("detects pre-release statements as Paper 1", () => {
    for (const name of [
      "Business_management_paper_1_pre-release_statement_HL_SL_May_2024.pdf",
      "M24 Business Management prerelease.pdf",
      "Business management pre release N23 TZ1.pdf",
      "BM_pre-seen_case_study_2025.pdf",
    ]) expect(detectPaper(name), name).toMatchObject({ subject: "business", kind: "prerelease", paperNumber: 1 });
    expect(detectPaper("Business_management_paper_2_pre-release.pdf").paperNumber).toBe(1);
    expect(detectPaper("May 2024 TZ2", "Business management\nPaper 1 pre-release statement\nCase study: Example Co")).toMatchObject({
      kind: "prerelease", paperNumber: 1, year: 2024, session: "May", timezone: "TZ2",
    });
  });

  it("markscheme wins over pre-release; pre-release wins over paper", () => {
    expect(detectPaper("Business_management_paper_1_pre-release_markscheme.pdf").kind).toBe("markscheme");
    expect(detectPaper("Business_management_paper_1__HL.pdf", "Paper 1 pre-release statement").kind).toBe("prerelease");
    expect(detectPaper("Business_management_paper_1__HL.pdf", "Markscheme\npre-release").kind).toBe("markscheme");
  });

  it("ignores pre-release mentions deep in a Paper 1 cover page", () => {
    const cover = "Business management\nHigher level\nPaper 1\n" + "Instructions to candidates. ".repeat(20) + "A clean copy of the pre-release statement is required.";
    expect(detectPaper("Business_management_paper_1__HL.pdf", cover).kind).toBe("paper");
  });

  it("reads common IB file names", () => {
    expect(detectPaper("Business_management_paper_1__HL.pdf")).toMatchObject({
      subject: "business", level: "HL", paperNumber: 1, kind: "paper",
    });
    expect(detectPaper("May 2023/Business_management_paper_2__markscheme__HL.pdf")).toMatchObject({
      subject: "business", paperNumber: 2, kind: "markscheme", level: "HL",
    });
    expect(detectPaper("Mathematics_applications_and_interpretation_paper_1__TZ1_SL.pdf")).toMatchObject({
      subject: "math-ai", level: "SL", timezone: "TZ1", paperNumber: 1,
    });
    expect(detectPaper("M23_Maths_AI_SL_P2_TZ2_MS.pdf")).toMatchObject({
      subject: "math-ai", year: 2023, session: "May", timezone: "TZ2", paperNumber: 2, kind: "markscheme",
    });
    expect(detectPaper("Psychology_paper_1__HL_SL_November_2022.pdf")).toMatchObject({
      subject: "psychology", level: "HL/SL", year: 2022, session: "November",
    });
    expect(detectPaper("N21 SEHS SL paper 3.pdf")).toMatchObject({ subject: "sehs", year: 2021, session: "November", paperNumber: 3 });
    expect(detectPaper("Sports_exercise_and_health_science_paper_2__SL.pdf").subject).toBe("sehs");
  });

  it("handles Spanish B and English A Language and Literature", () => {
    expect(detectPaper("Español B NM prueba 1 mayo 2024.pdf")).toMatchObject({
      subject: "spanish-b", level: "SL", paperNumber: 1, session: "May", year: 2024,
    });
    expect(detectPaper("Lengua_B_Prueba_2_NS_esquema_de_calificacion.pdf")).toMatchObject({
      subject: "spanish-b", level: "HL", paperNumber: 2, kind: "markscheme",
    });
    expect(detectPaper("Spanish_B_paper_1__SL.pdf").subject).toBe("spanish-b");
    expect(detectPaper("English_A_Language_and_literature_paper_1__SL.pdf")).toMatchObject({ subject: "english-a-ll", level: "SL" });
    expect(detectPaper("English A Lang and Lit HL P2.pdf")).toMatchObject({ subject: "english-a-ll", level: "HL", paperNumber: 2 });
  });

  it("falls back to first-page text, strictly", () => {
    const d = detectPaper("scan_0042.pdf", "Psychology\nHigher level\nPaper 2\nNovember 2021\nYou may not open this booklet");
    expect(d).toMatchObject({ subject: "psychology", level: "HL", paperNumber: 2, year: 2021, session: "November", kind: "paper" });
    // "may" as a verb must not set the session
    expect(detectPaper("scan.pdf", "You may use a calculator").session).toBeNull();
    expect(detectPaper("scan.pdf", "Dear Ms Smith").kind).toBe("paper");
    expect(detectPaper("scan.pdf", "Markscheme\nBusiness management").kind).toBe("markscheme");
  });

  it("pairs a paper with its markscheme", () => {
    const a = detectPaper("M23_Business_management_paper_1_HL.pdf");
    const b = detectPaper("M23_Business_management_paper_1_HL_markscheme.pdf");
    const key = (d: typeof a) => ({ subject: d.subject, level: d.level, year: d.year, session: d.session, timezone: d.timezone, paper_number: d.paperNumber });
    expect(sameExam(key(a), key(b))).toBe(true);
  });
  it("detects timezone 3", () => {
    expect(detectPaper("Mathematics_applications_and_interpretation_paper_1_TZ3_SL.pdf")).toMatchObject({
      subject: "math-ai", level: "SL", timezone: "TZ3", paperNumber: 1, kind: "paper",
    });
    expect(detectPaper("Mathematics_applications_and_interpretation_paper_2_TZ3_SL_markscheme.pdf")).toMatchObject({
      timezone: "TZ3", paperNumber: 2, kind: "markscheme",
    });
  });
  it("reads the IB paper code on the pages when the file name has no year", () => {
    const pages = "Mathematics: applications and interpretation\nStandard level\nPaper 2\n\n– 2 – M24/5/MATAI/SP2/ENG/TZ1/XX\n1. [Maximum mark: 14]";
    expect(detectPaper("Mathematics_applications_and_interpretation_paper_2_TZ1_SL.pdf", pages)).toMatchObject({
      subject: "math-ai", level: "SL", year: 2024, session: "May", timezone: "TZ1", paperNumber: 2, kind: "paper",
    });
    expect(detectPaper("Mathematics_applications_and_interpretation_paper_2_TZ3_SL_markscheme.pdf", "Markscheme\nN23/5/MATAI/SP2/ENG/TZ3/XX/M")).toMatchObject({
      year: 2023, session: "November", timezone: "TZ3", paperNumber: 2, kind: "markscheme",
    });
    expect(detectPaper("Math AISL Paper 2 TZA.pdf", "– 3 – M25/5/MATAI/SP2/ENG/TZ2/XX")).toMatchObject({
      subject: "math-ai", year: 2025, session: "May", timezone: "TZ2", paperNumber: 2, level: "SL",
    });
    expect(detectPaperCode("M24/3/BUSMT/HP3/ENG/TZ0/XX")).toMatchObject({ level: "HL", paperNumber: 3, year: 2024 });
  });
  it("reads a question paper's cover behind the licence page", () => {
    const pages = [
      "© International Baccalaureate Organization 2026 All rights reserved. No part of this product may be reproduced in any form or by any electronic or mechanical means, including information storage and retrieval systems, without the prior written permission from the IB. " + "x ".repeat(1200),
      "Session number 2226 – 5218 © International Baccalaureate Organization 2026 19 pages 1 hour 30 minutes 14 May 2026 Zone A afternoon Mathematics: applications and interpretation Standard level Paper 1 Instructions to students",
      "– 2 – 2226 – 5218 20EP02 Answers must be written within the answer boxes provided.",
    ];
    const text = withoutLicencePages(pages).slice(0, 3).join("\n");
    expect(detectPaper("Math AI SL past papers/Mathematics_applications_and_interpretation_paper_1_TZ1_SL.pdf", text)).toMatchObject({
      subject: "math-ai", level: "SL", year: 2026, session: "May", timezone: "TZ1", paperNumber: 1, kind: "paper",
    });
    expect(detectPaperCode("– 2 – 8825 – 7101")).toMatchObject({ session: "November", year: 2025 });
  });

  it("the PDF's own pages beat a misnamed file", () => {
    const name = "Math AI SL past papers/Mathematics_applications_and_interpretation_paper_1__TZ1_SL_markscheme.pdf";
    // A question paper saved under a markscheme name: cover box + session number.
    const paperCover = "Mathematics: applications and interpretation\nStandard level\nPaper 1\nCandidate session number\nInstructions to candidates\n8824 – 7201";
    expect(detectPaper(name, paperCover)).toMatchObject({ kind: "paper", kindFromPdf: true, paperNumber: 1, timezone: "TZ1" });
    // Page code without /M also means question paper.
    expect(detectPaper(name, "N24/5/MATAI/SP1/ENG/TZ1/XX").kind).toBe("paper");
    // The real markscheme keeps its kind.
    expect(detectPaper(name, "Markscheme\nN24/5/MATAI/SP1/ENG/TZ1/XX/M")).toMatchObject({ kind: "markscheme", kindFromPdf: true });
    // A paper named as a paper but whose pages are the markscheme.
    expect(detectPaper("Mathematics_applications_and_interpretation_paper_1_TZ1_SL.pdf", "Markscheme\nN24/5/MATAI/SP1/ENG/TZ1/XX/M").kind).toBe("markscheme");
    // No text (e.g. unreadable scan): falls back to the file name.
    expect(detectPaper(name, "")).toMatchObject({ kind: "markscheme", kindFromPdf: false });
  });

  it("reads SEHS Paper 1A / 1B", () => {
    expect(detectPaper("Sports science/Sports_exercise_and_health_science_paper_1A_TZ1_SL.pdf")).toMatchObject({
      subject: "sehs", level: "SL", timezone: "TZ1", paperNumber: 1, paperPart: "A", kind: "paper",
    });
    expect(detectPaper("Sports_exercise_and_health_science_paper_1B_TZ3_SL_markscheme.pdf")).toMatchObject({
      paperNumber: 1, paperPart: "B", kind: "markscheme",
    });
    expect(detectPaper("Sports_exercise_and_health_science_paper_2_TZ2_SL.pdf")).toMatchObject({ paperNumber: 2, paperPart: null });
    expect(detectPaper("scan.pdf", "Sports, exercise and health science\nStandard level\nPaper 1B\nInstructions to candidates")).toMatchObject({
      paperNumber: 1, paperPart: "B", kind: "paper",
    });
    expect(detectPaperCode("M26/4/SPEXS/SP1A/ENG/TZ1/XX/M")).toMatchObject({ paperNumber: 1, paperPart: "A", timezone: "TZ1", markscheme: true });
    // 1A and 1B never pair with each other's markscheme.
    const base = { subject: "sehs", level: "SL", year: 2026, session: "May", timezone: "TZ1", paper_number: 1 };
    expect(sameExam({ ...base, paper_part: "A" }, { ...base, paper_part: "B" })).toBe(false);
    expect(sameExam({ ...base, paper_part: null }, base)).toBe(true);
  });

  it("reads specimen papers", () => {
    expect(detectPaper("Sports_exercise_and_health_science_paper_1A_SL_specimen_2026.pdf")).toMatchObject({
      subject: "sehs", level: "SL", year: 2026, session: "Specimen", paperNumber: 1, paperPart: "A", kind: "paper",
    });
    expect(detectPaper("Psychology_paper_3_HL_specimen_2027_markscheme.pdf")).toMatchObject({
      subject: "psychology", level: "HL", year: 2027, session: "Specimen", paperNumber: 3, kind: "markscheme",
    });
    expect(detectPaper("scan.pdf", "Markscheme\nSpecimen paper\nPsychology\nHigher level and standard level\nPaper 2")).toMatchObject({
      session: "Specimen", paperNumber: 2, kind: "markscheme",
    });
    // "May" inside a sentence is not a session; a real May paper is unchanged.
    expect(detectPaper("Psychology_paper_1_HL_May_2027.pdf").session).toBe("May");
  });
});

describe("shared HL/SL markschemes", () => {
  const exam = (level: string | null, over = {}) => ({ subject: "english-a-ll", level, year: 2025, session: "May", timezone: "TZ1", paper_number: 1, ...over });
  it("fit the HL and the SL paper of the same exam only", () => {
    expect(sameExam(exam("HL"), exam("HL/SL"))).toBe(true);
    expect(sameExam(exam("SL"), exam("HL/SL"))).toBe(true);
    expect(sameExam(exam("HL"), exam("SL"))).toBe(false);
    expect(sameExam(exam(null), exam("HL/SL"))).toBe(false);
    expect(sameExam(exam("HL"), exam("HL/SL", { timezone: "TZ2" }))).toBe(false);
    expect(sameExam(exam("HL"), exam("HL/SL", { session: "November" }))).toBe(false);
    expect(sameExam(exam("HL", { timezone: null }), exam("HL/SL", { timezone: "TZ0" }))).toBe(true);
  });
  it("lose to a markscheme of exactly the paper's level", () => {
    expect(bestMatch(exam("HL"), [exam("HL/SL"), exam("HL")])?.level).toBe("HL");
    expect(bestMatch(exam("HL"), [exam("SL")])).toBeNull();
  });
  it("are recognised when the cover says Marking notes, not Markscheme", () => {
    const cover = "2226 – 0737/0738M\nMarking notes\nRemarques pour la notation\nNotas para la corrección\nMay / Mai / Mayo de 2026\nEnglish A: language and literature\nHigher level and standard level\nPaper 1";
    const ms = detectPaper("English_A_Language_and_literature_paper_1_TZ3_HLSL_markscheme.pdf", cover);
    expect(ms).toMatchObject({ subject: "english-a-ll", level: "HL/SL", year: 2026, session: "May", timezone: "TZ3", paperNumber: 1, kind: "markscheme" });
    // From the session number alone (ends in M), and a question paper's cover stays a paper.
    expect(detectPaperCode("2226 – 0737/0738M")).toMatchObject({ markscheme: true, year: 2026, session: "May" });
    expect(detectPaperCode("2226 – 0737")).toMatchObject({ markscheme: false });
    expect(detectPaper("x_HL.pdf", "2226 – 0737\nEnglish A: language and literature\nHigher level\nPaper 1\nInstructions to candidates").kind).toBe("paper");
  });
});

describe("Business case studies", () => {
  const f = (over = {}) => ({ subject: "business", level: "HL/SL", year: 2025, session: "May", timezone: null as string | null, paper_number: 1, ...over });
  it("link to Paper 1 in every timezone when they have none, else only their own", () => {
    const all = f(), tz2 = f({ timezone: "TZ2" });
    expect(caseStudyFor(f({ timezone: "TZ1" }), [tz2, all])).toBe(all);
    expect(caseStudyFor(f({ timezone: "TZ2" }), [all, tz2])).toBe(tz2);
    expect(caseStudyFor(f({ timezone: "TZ1" }), [tz2])).toBeNull();
    expect(caseStudyFor(f({ level: "HL", timezone: "TZ1" }), [all])).toBe(all);
    expect(caseStudyFor(f({ session: "November" }), [all])).toBeNull();
    expect(caseStudyFor(f({ paper_number: 2 }), [all])).toBeNull();
  });
  it("are told apart from the Paper 1 that mentions them", () => {
    const exam = "Business management\nHigher level and standard level\nPaper 1\n2 May 2025\nInstructions to candidates\nA clean copy of the pre-released statement is required for this paper";
    expect(detectPaper("Business_management_paper_1_TZ1_HLSL.pdf", exam)).toMatchObject({ kind: "paper", level: "HL/SL", paperNumber: 1 });
    const pre = "Business management\nPre-released statement\nHigher level and standard level\nPaper 1\nMay 2025\nInstructions to candidates";
    expect(detectPaper("bm.pdf", pre)).toMatchObject({ kind: "prerelease", paperNumber: 1, year: 2025 });
    expect(detectPaper("Business_management_paper_1_case_study_HLSL.pdf", "Business management\nCase study\nInstructions to candidates")).toMatchObject({ kind: "prerelease" });
    expect(detectPaper("Business_management_paper_1_case_study_HLSL_markscheme.pdf", "Markscheme\nMay 2025\nPaper 1")).toMatchObject({ kind: "markscheme" });
  });
});
