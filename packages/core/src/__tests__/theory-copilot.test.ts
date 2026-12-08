import { describe, expect, it } from "vitest";
import {
  LIBERAL_THEORY_REFERENCE_URL,
  buildSafeTheoryCopilotSystemPrompt,
  createDefaultOmpProject,
  explainProjectMusicTheoryPlain,
  validateAntiParrotingGuard,
} from "../index.js";

describe("Phase 3 Anti-Parroting Music Theory Co-Pilot", () => {
  it("blocks verbatim CJK/Latin textbook excerpts and copyright markers while allowing original plain explanations", () => {
    const fakeTextbookExcerpt =
      "这是一段受版权保护的第三方乐理教材原文段落，用于测试当模型逐字照抄超过二十四个连续汉字时防复述护栏能够立刻拦截。";

    // Verbatim copy -> blocked
    const verbatimBlocked = validateAntiParrotingGuard(
      `关于和声功能：${fakeTextbookExcerpt}`,
      { forbiddenReferenceSnippets: [fakeTextbookExcerpt] },
    );
    expect(verbatimBlocked.passed).toBe(false);
    expect(verbatimBlocked.violations.some((v) => v.includes("VERBATIM_CJK_OVERLAP"))).toBe(true);
    expect(verbatimBlocked.sanitizedText).toContain("防复述版权护栏");

    // Copyright marker -> blocked
    const markerBlocked = validateAntiParrotingGuard("© SoundQuest All rights reserved 节选自原文");
    expect(markerBlocked.passed).toBe(false);
    expect(markerBlocked.violations.some((v) => v.includes("COPYRIGHT_MARKER_DETECTED"))).toBe(true);

    // Original plain-language synthesis -> passes
    const clean = validateAntiParrotingGuard(
      "你的这段 C 大调进行里用 A7 指向 Dm7，靠临时升高的 C# 制造向前拉动感。",
      { forbiddenReferenceSnippets: [fakeTextbookExcerpt] },
    );
    expect(clean.passed).toBe(true);
    expect(clean.violations).toEqual([]);
  });

  it("explains the user's live project chords (V7/ii, ivm6, mode & avoid notes) in plain language with outbound reference link", () => {
    const project = createDefaultOmpProject();

    const secDomExplain = explainProjectMusicTheoryPlain(project, "为什么这里用了 A7 副属和弦？");
    expect(secDomExplain.guardResult.passed).toBe(true);
    expect(secDomExplain.answer).toContain("A7");
    expect(secDomExplain.answer).toContain("V7/ii");
    expect(secDomExplain.answer).toContain(LIBERAL_THEORY_REFERENCE_URL);
    expect(secDomExplain.groundedFacts.length).toBeGreaterThanOrEqual(3);

    const borrowExplain = explainProjectMusicTheoryPlain(project, "Fm6 借用和弦是什么作用？");
    expect(borrowExplain.guardResult.passed).toBe(true);
    expect(borrowExplain.answer).toContain("Fm6");

    const prompt = buildSafeTheoryCopilotSystemPrompt(project);
    expect(prompt).toContain("防复述版权护栏");
    expect(prompt).toContain(project.title);
    expect(prompt).toContain(LIBERAL_THEORY_REFERENCE_URL);
  });
});
