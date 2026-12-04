import HomeLearningOverview from "../features/learning/HomeLearningOverview";
import type { ThemeColors } from "../types";

export default function TodayPage({ c }: { c: ThemeColors }) {
  return (
    <div className="max-w-6xl mx-auto space-y-5 pb-8 zen-page-enter">
      <HomeLearningOverview c={c} />
    </div>
  );
}
