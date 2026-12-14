import { Link } from "react-router";
import { MODULE_PATHS } from "@shared/learning";
import type { UserProfile } from "@shared/schemas";
import { navigationFor } from "../app/navigation";
import DailyGoalCard from "../features/goals/DailyGoalCard";
import { useLearningSnapshot } from "../features/learning/useStudyActivity";
import { recentVisits, detailRoute } from "../features/navigation/studyHistory";
import { formatPlaybackClock, loadPlaybackPosition } from "../features/media/playbackProgress";
import type { ThemeColors } from "../types";

export default function TodayPage({ c, user }: { c: ThemeColors; user: UserProfile | null }) {
  const { resume } = useLearningSnapshot();
  const groups = navigationFor(user, false).mobile;
  const entries = groups.filter(g => !["今日","我的"].includes(g.title)).flatMap(g=>g.items);
  const history = recentVisits();
  const visits = [...history, ...Object.values(resume).filter(r => {
    // Course activity and dictation share a reporting category.
    return !history.some(v => v.id === r.contentId || v.path === MODULE_PATHS[r.module]);
  }).map(r => ({
    path: MODULE_PATHS[r.module], title:r.title, id:r.contentId, at:r.at,
  }))].filter(row => entries.some(e => e.to === row.path))
    .sort((a,b)=>b.at-a.at);
  const seen = new Set<string>();
  const rows = visits.flatMap(visit => {
    const item = entries.find(e => e.to === visit.path);
    if (!item || seen.has(item.to)) return [];
    seen.add(item.to);
    const kind = ({"/reading":"novel","/podcasts":"podcast","/articles":"article","/shows":"show","/american-english":"course","/englishpod":"course"} as Record<string,string>)[item.to];
    const seconds = kind && visit.id ? loadPlaybackPosition(kind + ":" + visit.id) : 0;
    return [{...item, to: detailRoute(item.to,visit.id), title: visit.title, time: seconds ? formatPlaybackClock(seconds) : ""}];
  });
  const suggestions = ["/articles","/shows","/reading","/podcasts","/american-english","/englishpod","/words", ...entries.map(e=>e.to)];
  const starters = Array.from(new Set(suggestions)).flatMap(to => {
    const item = entries.find(e=>e.to===to);
    return item && !seen.has(to) ? [{...item, title:item.label, time:""}] : [];
  });
  const [main, ...others] = [...rows, ...starters];
  return <div className="zen-page-enter mx-auto max-w-3xl space-y-5 px-1 py-2 sm:py-5">
    <DailyGoalCard c={c} />
    {main && <Link to={main.to} className="today-feature relative block overflow-hidden rounded-3xl p-5 sm:p-7">
      <svg aria-hidden="true" className="absolute -right-5 bottom-0 w-36 sm:right-1 sm:w-48" viewBox="0 0 168 156" fill="none" stroke="currentColor" opacity=".33">
        <circle cx="87" cy="66" r="33" fill="currentColor" opacity=".38"/>
        {Array.from({length:9},(_,i)=><path key={i} d={`M0 ${102+i*5} Q50 ${64+i*6} 86 ${106+i*4} Q124 ${62+i*6} 176 ${95+i*5}`}/>)}
        <path d="M86 106v34M36 56l7-4 6 5 8-7 6 2"/>
      </svg>
      <div className="relative max-w-[80%]">
        <div className="flex items-center gap-2 text-[13px]">{main.icon}{rows.length ? main.title === main.label ? "上次学习" : main.label : "开始学习"}{main.time && <span>· {main.time}</span>}</div>
        <h2 className="mt-2 line-clamp-2 text-[25px] font-semibold leading-tight" style={{fontFamily:"var(--font-serif)"}}>{main.title}</h2>
        <span className="mt-5 inline-flex items-center gap-3 rounded-full bg-card px-5 py-2.5 text-sm font-semibold text-accent">{rows.length ? "继续学习" : "进入课程"} <span>→</span></span>
      </div>
    </Link>}
    <section>
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">{rows.length > 1 ? "最近学习" : "推荐学习"}</h2>
        <Link to="/reports" className="py-2 text-xs text-muted-fg">学习报告 ›</Link>
      </div>
      <div className="divide-y divide-[var(--border-subtle)]">
        {(rows.length > 1 ? rows.slice(1,5) : others.slice(0,4)).map(item=><Link key={item.to} to={item.to} className="flex min-h-14 items-center gap-3 py-2">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-info-dim text-accent [&_svg]:size-[18px]">{item.icon}</span>
          <div className="min-w-0 flex-1"><div className="text-sm font-medium">{item.label}</div>
          {item.label !== item.title && <div className="truncate text-xs text-muted-fg">{item.title}</div>}</div>
          <span className="text-xs text-muted-fg">{item.time}</span><span className="text-muted-fg">›</span>
        </Link>)}
      </div>
    </section>
  </div>;
}
