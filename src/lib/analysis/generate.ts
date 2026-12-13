import type { AnalysisInput } from "./input";
import { generateMockReport } from "./mock";
import { parseReport, type AnalysisReport } from "./report";

/**
 * 現在はモックのみ。Claude APIを接続するときは、この定数と generateRaw を差し替える。
 * 応答の検証（parseReport）は、モックでも実APIでも同じものを通す。
 */
export const ANALYSIS_PROVIDER = "mock";

async function generateRaw(input: AnalysisInput): Promise<string> {
  return generateMockReport(input);
}

export async function generateReport(
  input: AnalysisInput,
  generate: (input: AnalysisInput) => Promise<string> = generateRaw,
): Promise<AnalysisReport> {
  return parseReport(await generate(input), input);
}
