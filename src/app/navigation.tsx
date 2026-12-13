import type { ReactNode } from "react";
import type { UserProfile } from "@shared/schemas";
import { canAccessPath } from "@shared/menus";
import { navigationIcons as ICONS } from "../components/ui/navigationIcons";

export type NavItem = { to: string; label: string; icon: ReactNode; androidOnly?: boolean };

const MINE_BASE_ITEMS: NavItem[] = [
  { to: "/updates", label: "检查更新", icon: ICONS.reports, androidOnly: true },
  { to: "/downloads", label: "离线下载", icon: ICONS.listening, androidOnly: true },
  { to: "/chunks", label: "我的收藏", icon: ICONS.chunks },
  { to: "/wrongbook", label: "错题", icon: ICONS.wrongbook },
  { to: "/reports", label: "报告", icon: ICONS.reports },
];

export type NavGroup = { title: string; icon: ReactNode; items: NavItem[] };

const NAV_GROUPS: NavGroup[] = [
  {
    title: "今日",
    icon: ICONS.today,
    items: [
      { to: "/today", label: "今日", icon: ICONS.today },
      { to: "/review", label: "今日复习", icon: ICONS.wrongbook },
    ],
  },
  {
    title: "赖世雄",
    icon: ICONS.listening,
    items: [{ to: "/american-english", label: "赖世雄", icon: ICONS.listening }],
  },
  {
    title: "词汇",
    icon: ICONS.word,
    items: [
      { to: "/words", label: "单词", icon: ICONS.word },
      { to: "/phrases", label: "短语", icon: ICONS.phrase },
      { to: "/sentences", label: "句子", icon: ICONS.sentence },
    ],
  },
  {
    title: "视听",
    icon: ICONS.reading,
    items: [
      { to: "/reading", label: "小说", icon: ICONS.reading },
      { to: "/shows", label: "影视", icon: ICONS.shows },
      { to: "/podcasts", label: "播客", icon: ICONS.podcasts },
      { to: "/englishpod", label: "EnglishPod", icon: ICONS.listening },
    ],
  },
  {
    title: "训练",
    icon: ICONS.train,
    items: [
      { to: "/practice", label: "翻译", icon: ICONS.practice },
      { to: "/listening", label: "听写", icon: ICONS.listening },
      { to: "/writing", label: "写作", icon: ICONS.writing },
    ],
  },
  {
    title: "我的",
    icon: ICONS.mine,
    items: MINE_BASE_ITEMS,
  },
];

export function personalItems(user: UserProfile | null | undefined, android: boolean) {
  const items = MINE_BASE_ITEMS.filter(item => !item.androidOnly || android);
  if (user?.role === "admin") items.push({ to: "/admin", label: "用户管理", icon: ICONS.admin });
  return items;
}

export function navigationFor(user: UserProfile | null | undefined, android: boolean) {
  const desktop = NAV_GROUPS.map(group => ({
    ...group,
    items: group.title === "我的"
      ? personalItems(user, android)
      : group.items.filter(item => !user || canAccessPath(user, item.to)),
  })).filter(group => group.items.length > 0);
  const media = desktop.filter(group => group.title === "赖世雄" || group.title === "视听");
  const mobile = ["今日", "词汇", "视听", "训练", "我的"].flatMap(title => {
    if (title === "视听") return media.length
      ? [{ title, icon: ICONS.listening, items: media.flatMap(group => group.items) }]
      : [];
    return desktop.filter(group => group.title === title);
  });
  return { desktop, mobile };
}
