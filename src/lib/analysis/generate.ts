import type { AnalysisInput } from "./input";
import { generateMockReport } from "./mock";
import { parseReport, type AnalysisReport } from "./report";

/** 応答を作り、検証を通ったものだけを返す。モックでも実APIでも同じ検証を使う。 */
export async function generateReport(
  input: AnalysisInput,
  generate: (input: AnalysisInput) => string | Promise<string> = generateMockReport,
): Promise<AnalysisReport> {
  return parseReport(await generate(input), input);
}
