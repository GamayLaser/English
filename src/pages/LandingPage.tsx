import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import BrandLogo from "../components/ui/BrandLogo";
import { navigationIcons as ICONS } from "../components/ui/navigationIcons";
import type { Theme } from "../types";
import { safeRedirectPath } from "../app/authSession";

/*
 * Public product page shown to visitors without a session.
 * Every number below is counted from the content shipped in this repository
 * (public/*-data indexes, December 2026). Update them together with the content.
 */
const STATS: Array<{ value: string; unit: string; label: string; note: string }> = [
  { value: "6", unit: "册", label: "分级英文小说", note: "1,047 章逐句对齐朗读" },
  { value: "365", unit: "集", label: "EnglishPod", note: "对话 + 讲解双语字幕" },
  { value: "120", unit: "集", label: "精选双语播客", note: "句级时间轴点读" },
  { value: "364", unit: "课", label: "赖世雄美语", note: "从入门到进阶全套" },
  { value: "111", unit: "部/集", label: "影视与 Let's Learn English", note: "82 集 VOA 课程 · 22 集美剧 · 7 部电影" },
  { value: "4,527", unit: "条", label: "分级单词与词组", note: "92 个主题分类 · 另有 9,259 条情境句子" },
];


const ANDROID_APK_URL = "https://riverains.top/api/app-updates/releases/Cadence-1.3.9.apk";
const ANDROID_APK_VERSION = "1.3.9";
const WINDOWS_ZIP_URL = "https://riverains.top/downloads/Cadence-0.1.0-win-x64.zip";
const WINDOWS_ZIP_VERSION = "0.1.0";

const MODULES: Array<{ id: string; tag: string; title: string; lead: string; points: string[]; icon: ReactNode }> = [
  {
    id: "novel",
    tag: "分级小说精读",
    title: "一本一本，把原版书真正读完",
    lead: "6 册分级英文小说、1,047 章，原声朗读与文字逐句对齐。读到哪、听到哪，进度自动记住。",
    points: ["单句循环、倍速与跟读节奏自由控制", "点击任意单词即查释义，一键收入生词本", "双页书本排版，长时间阅读不累眼"],
    icon: ICONS.reading,
  },
  {
    id: "podcast",
    tag: "EnglishPod & 双语播客",
    title: "听得懂的真实对话，才是你的英语",
    lead: "365 集 EnglishPod 与 120 集精选播客，每一句都有中英对照与时间轴，听不清的地方点一下就回放。",
    points: ["对话与讲解分开练，先听懂再精学", "中文译文一键显隐，逼自己先用耳朵", "后台播放，通勤路上也能刷完一集"],
    icon: ICONS.podcasts,
  },
  {
    id: "lai",
    tag: "赖世雄美语",
    title: "经典系统课，按课推进不迷路",
    lead: "赖世雄美语 364 课，从入门、初级、中级到进阶，课程目录与学习进度一目了然。",
    points: ["课文与音频同步，逐句点读", "已完成课程自动标记", "适合打基础与系统复习语法表达"],
    icon: ICONS.listening,
  },
  {
    id: "shows",
    tag: "美剧 / 电影 / Let's Learn English",
    title: "看剧不再只是看字幕",
    lead: "111 部/集影视内容配精确对齐的双语字幕：82 集 VOA Let's Learn English 课程、22 集美剧与 7 部经典电影。",
    points: ["字幕逐句可点，跳到这一句的原声", "一句话反复听，直到听清每个连读", "生词带着剧情语境进入复习"],
    icon: ICONS.shows,
  },
  {
    id: "vocab",
    tag: "分级词汇与今日复习",
    title: "在语境里记住，到期了再复习",
    lead: "4,527 条单词与词组（92 个主题分类）加 9,259 条覆盖 16 个生活场景的情境句子，全部以 100 分制标注难度，从你能学会的那一档开始。",
    points: ["今日待复习队列，按遗忘规律安排", "生词可回跳到原文出处，带着句子复习", "收藏、错题、学习报告集中管理"],
    icon: ICONS.word,
  },
  {
    id: "ai",
    tag: "翻译与写作 · AI 出题",
    title: "练你刚好需要练的那一题",
    lead: "AI 根据你的能力水平、做过的题和错题，生成难度匹配的翻译与写作练习，并给出逐句批改反馈。",
    points: ["100 分制难度，循序渐进不劝退", "错题自动回流，薄弱点反复巩固", "对比式批改，看清每一处改进"],
    icon: ICONS.practice,
  },
];

const STEPS = [
  { n: "01", title: "听读输入", body: "从小说、播客、课程或影视里挑一段你感兴趣的真实英语，原声与文本同步呈现。" },
  { n: "02", title: "即点即查 · 单句精磨", body: "听不清就单句循环，不认识就点一下查词。右侧快捷操作栏，单手就能完成。" },
  { n: "03", title: "间隔复习 · 语境回跳", body: "生词进入今日待复习队列，复习时一键回到原句，让记忆和语境绑在一起。" },
  { n: "04", title: "AI 出题 · 实战检验", body: "按你的水平和错题生成翻译、写作练习，用输出检验输入，形成完整闭环。" },
];

const FAQS = [
  {
    q: "怎么获得账号？",
    a: "Cadence 目前采用账号制使用：已有账号直接登录；新用户可凭管理员发放的邀请码自助注册，或请管理员直接为你开通账号。",
  },
  {
    q: "手机和电脑的学习进度会同步吗？",
    a: "会。登录同一账号后，阅读与播放进度、生词、收藏、错题和练习记录都会同步到云端，换设备接着学。",
  },
  {
    q: "可以离线学习吗？",
    a: "可以。Android App 支持把小说、播客、课程和影视音视频下载到手机，没有网络时照样播放；联网后进度自动同步。",
  },
  {
    q: "适合什么水平的人？",
    a: "从入门到进阶都能找到合适内容：Let's Learn English 和赖世雄入门课适合打基础，EnglishPod 与分级小说适合进阶，美剧电影适合挑战真实语速。",
  },
];

function SectionHeading({ eyebrow, title, lead, center = false }: { eyebrow: string; title: ReactNode; lead?: string; center?: boolean }) {
  return (
    <div className={`max-w-2xl ${center ? "mx-auto text-center" : ""}`}>
      <p className="text-[12px] font-semibold tracking-[0.16em] uppercase" style={{ color: "var(--accent-secondary)" }}>{eyebrow}</p>
      <h2 className="mt-3 text-[26px] sm:text-[32px] leading-[1.25] font-semibold tracking-tight" style={{ fontFamily: "var(--font-serif)", color: "var(--text-primary)" }}>
        {title}
      </h2>
      {lead && <p className="mt-3 text-[15px] sm:text-base leading-relaxed" style={{ color: "var(--text-secondary)" }}>{lead}</p>}
    </div>
  );
}

function CheckIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="mt-[3px] shrink-0">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

/** A faithful, static rendering of the reader: bilingual cues, timeline and the right-hand action rail. */
function ProductPreview() {
  const cues = [
    { t: "00:41", en: "I've been meaning to ask you something.", zh: "我一直想问你一件事。", active: false },
    { t: "00:44", en: "Would you mind if I borrowed your notes?", zh: "你介意我借一下你的笔记吗？", active: true },
    { t: "00:48", en: "Not at all. Help yourself.", zh: "一点也不介意，你随便用。", active: false },
  ];
  const rail = ["单句循环", "上一句", "下一句", "1.0×", "译文"];
  return (
    <div className="relative">
      <div aria-hidden="true" className="pointer-events-none absolute -inset-y-6 inset-x-0 sm:-inset-10 rounded-[40px] opacity-70 blur-2xl" style={{ background: "radial-gradient(60% 60% at 70% 30%, var(--accent-soft-strong), transparent 70%), radial-gradient(50% 50% at 20% 80%, var(--accent-secondary-soft), transparent 70%)" }} />
      <div className="relative rounded-[22px] overflow-hidden" style={{ background: "var(--bg-elevated)", border: "1px solid var(--border-subtle)", boxShadow: "var(--shadow-book)" }}>
        <div className="flex items-center justify-between gap-2 px-3 sm:px-4 py-3 border-b" style={{ borderColor: "var(--border-subtle)" }}>
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-grid size-7 shrink-0 place-items-center rounded-lg" style={{ background: "var(--accent-soft)", color: "var(--accent-primary)" }}>{ICONS.podcasts}</span>
            <div className="min-w-0">
              <p className="text-[12.5px] sm:text-[13px] font-semibold leading-snug sm:truncate" style={{ color: "var(--text-primary)" }}>EnglishPod · <span className="whitespace-nowrap">Borrowing Notes</span></p>
              <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>双语字幕 · 句级时间轴</p>
            </div>
          </div>
          <span className="shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold zen-tnum" style={{ background: "var(--accent-secondary-soft)", color: "var(--accent-secondary)" }}>难度 42 / 100</span>
        </div>
        <div className="flex">
          <div className="flex-1 min-w-0 p-4 sm:p-5 space-y-3">
            {cues.map((cue) => (
              <div key={cue.t} className="rounded-xl px-3 py-2.5 transition-colors" style={cue.active ? { background: "var(--accent-soft)", boxShadow: "inset 3px 0 0 var(--accent-primary)" } : undefined}>
                <div className="flex items-baseline gap-2">
                  <span className="text-[11px] zen-tnum shrink-0" style={{ color: "var(--text-muted)" }}>{cue.t}</span>
                  <p className="text-[14.5px] sm:text-[15px] leading-snug" style={{ fontFamily: "var(--font-reading)", color: "var(--text-primary)" }}>
                    {cue.active ? (
                      <>Would you mind if I <span className="rounded px-0.5" style={{ background: "var(--accent-secondary-soft)", color: "var(--accent-secondary)", textDecoration: "underline", textUnderlineOffset: 3 }}>borrowed</span> your notes?</>
                    ) : cue.en}
                  </p>
                </div>
                <p className="mt-1 pl-[42px] text-[12.5px]" style={{ color: "var(--text-secondary)" }}>{cue.zh}</p>
              </div>
            ))}
            <div className="ml-[42px] rounded-xl p-3 text-[12.5px] leading-relaxed" style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}>
              <p><strong style={{ color: "var(--text-primary)" }}>borrow</strong> <span style={{ color: "var(--text-muted)" }}>/ˈbɑːroʊ/ v.</span></p>
              <p style={{ color: "var(--text-secondary)" }}>借（入）；已加入今日待复习 · 可回跳原句</p>
            </div>
            <div className="pt-1">
              <div className="h-1.5 rounded-full overflow-hidden" style={{ background: "var(--bg-subtle)" }}>
                <div className="h-full rounded-full" style={{ width: "38%", background: "var(--accent-primary)" }} />
              </div>
              <div className="mt-1.5 flex justify-between text-[11px] zen-tnum" style={{ color: "var(--text-muted)" }}><span>00:44</span><span>单句循环中 · 第 2 遍</span><span>01:56</span></div>
            </div>
          </div>
          <div className="w-[64px] sm:w-[72px] shrink-0 border-l py-4 flex flex-col items-center gap-2" style={{ borderColor: "var(--border-subtle)", background: "var(--bg-surface)" }} aria-label="右侧快捷操作栏示意">
            {rail.map((label, i) => (
              <span key={label} className="w-[52px] sm:w-[58px] rounded-xl py-2 text-center text-[11px] font-medium leading-tight" style={i === 0 ? { background: "var(--accent-primary)", color: "var(--accent-on-primary)" } : { background: "var(--bg-subtle)", color: "var(--text-secondary)" }}>
                {label}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LandingPage({ theme, onToggleTheme }: { theme: Theme; onToggleTheme: () => void }) {
  const [params] = useSearchParams();
  const rawRedirect = params.get("redirect");
  const loginHref = rawRedirect ? `/login?redirect=${encodeURIComponent(safeRedirectPath(rawRedirect))}` : "/login";
  const [activeModule, setActiveModule] = useState(MODULES[0].id);
  const module = MODULES.find((m) => m.id === activeModule) ?? MODULES[0];

  const primaryBtn = "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-6 text-[15px] font-semibold ui-btn-primary transition-all active:scale-[0.98]";
  const secondaryBtn = "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-6 text-[15px] font-medium ui-btn-secondary transition-all";

  return (
    <div className="min-h-dvh" style={{ background: "var(--bg-canvas)", color: "var(--text-primary)" }}>
      <header className="sticky top-0 z-40 border-b zen-glass" style={{ background: "color-mix(in srgb, var(--bg-surface) 88%, transparent)", borderColor: "var(--border-subtle)", paddingTop: "env(safe-area-inset-top)" }}>
        <div className="mx-auto max-w-[1180px] h-[60px] px-4 sm:px-6 flex items-center justify-between gap-3">
          <a href="#top" className="flex min-h-10 items-center gap-2 shrink-0" aria-label="Cadence 首页">
            <BrandLogo size={28} />
            <span className="text-[19px] font-semibold tracking-tight" style={{ fontFamily: "var(--font-serif)" }}>Cadence</span>
          </a>
          <nav aria-label="页面导航" className="hidden md:flex items-center gap-1 text-[14px]">
            {[["#modules", "核心模块"], ["#loop", "学习闭环"], ["#downloads", "客户端下载"], ["#why", "为什么选 Cadence"], ["#faq", "常见问题"]].map(([href, label]) => (
              <a key={href} href={href} className="rounded-lg px-3 py-2 transition-colors hover:opacity-80" style={{ color: "var(--text-secondary)" }}>{label}</a>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onToggleTheme} aria-label="切换主题" className="inline-grid size-11 md:size-10 place-items-center rounded-xl cursor-pointer" style={{ background: "var(--bg-subtle)", color: "var(--text-secondary)" }}>
              {theme === "dark" ? ICONS.sun : ICONS.moon}
            </button>
            <Link to={loginHref} className="inline-flex min-h-11 md:min-h-10 items-center rounded-xl px-4 text-[14px] font-semibold ui-btn-primary" style={{ background: "var(--accent-primary)", color: "var(--accent-on-primary)" }}>
              立即登录
            </Link>
          </div>
        </div>
      </header>

      <main id="top">
        {/* Hero */}
        <section className="mx-auto max-w-[1180px] px-4 sm:px-6 pt-10 sm:pt-16 lg:pt-20 pb-14 sm:pb-20 grid lg:grid-cols-[1.05fr_1fr] xl:grid-cols-[1.1fr_1fr] gap-10 lg:gap-14 items-center">
          <div className="zen-page-enter">
            <p className="inline-flex items-center gap-2 rounded-full px-3 py-1 text-[12.5px] font-medium" style={{ background: "var(--accent-soft)", color: "var(--accent-primary)" }}>
              <span className="size-1.5 rounded-full" style={{ background: "var(--accent-secondary)" }} />
              原声 · 双语 · 句级精学的英语学习平台
            </p>
            <h1 className="landing-hero-title mt-5 text-[34px] sm:text-[46px] lg:text-[52px] leading-[1.15] font-semibold tracking-tight [word-break:keep-all] [overflow-wrap:normal]" style={{ fontFamily: "var(--font-serif)" }}>
              背了就忘、听不懂<span className="whitespace-nowrap">连读</span>、<br className="hidden sm:block" />看剧跟不上？
              <span className="block mt-2" style={{ color: "var(--accent-primary)" }}>在真实语境里<wbr />把英语<span className="whitespace-nowrap">学会</span>。</span>
            </h1>
            <p className="mt-5 max-w-xl text-[16px] sm:text-[17px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>
              Cadence 把分级小说、EnglishPod、赖世雄美语、美剧电影放进同一个精学工具：
              <strong style={{ color: "var(--text-primary)", fontWeight: 600 }}>听、读、查、练、复习</strong>一气呵成，每一句都能单独精磨，每个生词都带着出处复习。
            </p>
            <div className="mt-8 flex flex-col sm:flex-row gap-3">
              <Link to={loginHref} className={primaryBtn} style={{ background: "var(--accent-primary)", color: "var(--accent-on-primary)" }}>
                登录开始学习
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
              </Link>
              <a href="#modules" className={secondaryBtn} style={{ background: "var(--bg-surface)", border: "1px solid var(--border-strong)", color: "var(--text-primary)" }}>
                了解全部功能
              </a>
            </div>
            <ul className="mt-7 flex flex-wrap gap-x-5 gap-y-2 text-[13px]" style={{ color: "var(--text-secondary)" }}>
              {["网页 · Android · Windows", "离线下载 · 后台播放", "多设备进度同步"].map((item) => (
                <li key={item} className="inline-flex items-center gap-1.5"><span style={{ color: "var(--status-success)" }}><CheckIcon /></span>{item}</li>
              ))}
            </ul>
          </div>
          <ProductPreview />
        </section>

        {/* Real content scale */}
        <section aria-label="内容规模" className="border-y" style={{ borderColor: "var(--border-subtle)", background: "var(--bg-surface)" }}>
          <div className="mx-auto max-w-[1180px] px-4 sm:px-6 py-10 sm:py-12">
            <p className="text-center text-[13px]" style={{ color: "var(--text-muted)" }}>平台现有学习内容（按实际收录统计）</p>
            <dl className="mt-6 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-x-4 gap-y-7">
              {STATS.map((s) => (
                <div key={s.label} className="text-center lg:text-left">
                  <dt className="sr-only">{s.label}</dt>
                  <dd>
                    <span className="text-[30px] sm:text-[34px] font-semibold zen-tnum tracking-tight" style={{ fontFamily: "var(--font-serif)", color: "var(--accent-primary)" }}>{s.value}</span>
                    <span className="ml-1 text-[13px]" style={{ color: "var(--text-secondary)" }}>{s.unit}</span>
                    <p className="mt-1 text-[14px] font-medium" style={{ color: "var(--text-primary)" }}>{s.label}</p>
                    <p className="mt-0.5 text-[12.5px] leading-snug" style={{ color: "var(--text-muted)" }}>{s.note}</p>
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* Pain vs solution */}
        <section id="why" className="scroll-mt-20 mx-auto max-w-[1180px] px-4 sm:px-6 py-16 sm:py-24">
          <SectionHeading center eyebrow="为什么选 Cadence" title="不是学得不够多，而是学的方式断了线" lead="背单词软件只给你孤立的词，刷剧只给你一闪而过的字幕。英语真正长在“听懂一句、用出一句”的反复里。" />
          <div className="mt-10 sm:mt-12 grid md:grid-cols-2 gap-4 sm:gap-5">
            <div className="rounded-2xl p-6 sm:p-7" style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}>
              <p className="text-[13px] font-semibold tracking-wide" style={{ color: "var(--text-muted)" }}>常见的学习方式</p>
              <ul className="mt-4 space-y-4">
                {[
                  ["背单词软件", "词与语境脱节，认识却不会用，几天就忘。"],
                  ["直接刷美剧", "字幕一闪而过，听不清的地方只能拖进度条乱找。"],
                  ["零散的听力材料", "没有译文、没有时间轴，卡住了就只能放弃。"],
                  ["只输入不输出", "看了很多，写一句、译一句时还是卡壳。"],
                ].map(([title, body]) => (
                  <li key={title} className="flex gap-3">
                    <span className="mt-1.5 size-2 rounded-full shrink-0" style={{ background: "var(--border-strong)" }} />
                    <div><p className="text-[15px] font-medium">{title}</p><p className="mt-0.5 text-[14px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>{body}</p></div>
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-2xl p-6 sm:p-7" style={{ background: "var(--accent-soft)", border: "1px solid var(--accent-soft-strong)" }}>
              <p className="text-[13px] font-semibold tracking-wide" style={{ color: "var(--accent-primary)" }}>Cadence 的做法</p>
              <ul className="mt-4 space-y-4">
                {[
                  ["原声精听 + 点句循环", "每一句都有时间轴，听不清就单句反复，直到听清连读。"],
                  ["即点即查", "不认识的词点一下就有释义，顺手收进生词本。"],
                  ["语境生词复习", "到期的词带着原句回来，一键回跳到出处再听一遍。"],
                  ["AI 针对性出题", "按你的水平和错题出翻译、写作题，把输入变成输出。"],
                ].map(([title, body]) => (
                  <li key={title} className="flex gap-3">
                    <span style={{ color: "var(--accent-primary)" }}><CheckIcon /></span>
                    <div><p className="text-[15px] font-medium">{title}</p><p className="mt-0.5 text-[14px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>{body}</p></div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* Modules */}
        <section id="modules" className="scroll-mt-20 border-t" style={{ borderColor: "var(--border-subtle)", background: "var(--bg-surface)" }}>
          <div className="mx-auto max-w-[1180px] px-4 sm:px-6 py-16 sm:py-24">
            <SectionHeading eyebrow="核心模块" title="六大模块，覆盖从输入到输出的每一步" lead="同一套精学交互贯穿所有内容：句级时间轴、即点即查、右侧快捷操作栏、进度与生词全局同步。" />
            <div role="tablist" aria-label="核心模块" className="relative mt-8 -mx-4 px-4 sm:mx-0 sm:px-0 flex min-w-0 max-w-none gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
              {MODULES.map((m) => {
                const active = m.id === module.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveModule(m.id)}
                    className="shrink-0 inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-[14px] font-medium transition-colors cursor-pointer"
                    style={active ? { background: "var(--accent-primary)", color: "var(--accent-on-primary)" } : { background: "var(--bg-canvas)", color: "var(--text-secondary)", border: "1px solid var(--border-subtle)" }}
                  >
                    <span className="opacity-90">{m.icon}</span>{m.tag}
                  </button>
                );
              })}
            </div>
            <div role="tabpanel" className="mt-6 grid lg:grid-cols-[1.1fr_1fr] gap-5">
              <div className="rounded-2xl p-6 sm:p-8" style={{ background: "var(--bg-elevated)", border: "1px solid var(--border-subtle)", boxShadow: "var(--shadow-card)" }}>
                <p className="text-[13px] font-semibold" style={{ color: "var(--accent-secondary)" }}>{module.tag}</p>
                <h3 className="mt-2 text-[22px] sm:text-[26px] leading-snug font-semibold" style={{ fontFamily: "var(--font-serif)" }}>{module.title}</h3>
                <p className="mt-3 text-[15px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>{module.lead}</p>
                <ul className="mt-5 space-y-2.5">
                  {module.points.map((p) => (
                    <li key={p} className="flex gap-2.5 text-[14.5px]"><span style={{ color: "var(--accent-primary)" }}><CheckIcon /></span>{p}</li>
                  ))}
                </ul>
              </div>
              <div className="grid grid-cols-2 gap-3 content-start">
                {MODULES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setActiveModule(m.id)}
                    className="text-left rounded-2xl p-4 transition-all cursor-pointer zen-card-hover"
                    style={{ background: m.id === module.id ? "var(--accent-soft)" : "var(--bg-canvas)", border: `1px solid ${m.id === module.id ? "var(--accent-soft-strong)" : "var(--border-subtle)"}` }}
                  >
                    <span className="inline-grid size-9 place-items-center rounded-xl" style={{ background: "var(--bg-surface)", color: "var(--accent-primary)" }}>{m.icon}</span>
                    <p className="mt-3 text-[14px] font-semibold leading-snug">{m.tag}</p>
                    <p className="mt-1 text-[12.5px] leading-snug" style={{ color: "var(--text-muted)" }}>{m.title}</p>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Learning loop */}
        <section id="loop" className="scroll-mt-20 mx-auto max-w-[1180px] px-4 sm:px-6 py-16 sm:py-24">
          <SectionHeading center eyebrow="学习闭环" title="四步沉浸式闭环，让每一分钟都算数" />
          <ol className="mt-10 sm:mt-12 grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {STEPS.map((s, i) => (
              <li key={s.n} className="relative rounded-2xl p-6" style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}>
                <span className="text-[28px] font-semibold zen-tnum" style={{ fontFamily: "var(--font-serif)", color: "var(--accent-secondary)" }}>{s.n}</span>
                <h3 className="mt-2 text-[17px] font-semibold">{s.title}</h3>
                <p className="mt-2 text-[14px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>{s.body}</p>
                {i < STEPS.length - 1 && (
                  <span aria-hidden="true" className="hidden lg:block absolute top-1/2 -right-3 -translate-y-1/2 z-10 size-6 rounded-full text-center leading-6 text-[12px]" style={{ background: "var(--bg-canvas)", color: "var(--text-muted)", border: "1px solid var(--border-subtle)" }}>→</span>
                )}
              </li>
            ))}
          </ol>
        </section>

        {/* Downloads · Android + Windows */}
        <section id="downloads" className="scroll-mt-20 border-y" style={{ borderColor: "var(--border-subtle)", background: "var(--bg-surface)" }}>
          <div className="mx-auto max-w-[1180px] px-4 sm:px-6 py-16 sm:py-24">
            <SectionHeading
              center
              eyebrow="客户端下载"
              title="Android 扫码安装 · Windows 一键下载"
              lead="网页随时可用；手机和电脑客户端登录后，进度与生词自动同步。安装包需登录账号后才能进入学习内容。"
            />
            <div className="mt-10 sm:mt-12 grid md:grid-cols-2 gap-5 lg:gap-6">
              {/* Android */}
              <div className="rounded-2xl p-6 sm:p-7 flex flex-col" style={{ background: "var(--bg-elevated)", border: "1px solid var(--border-subtle)", boxShadow: "var(--shadow-card)" }}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[13px] font-semibold tracking-wide" style={{ color: "var(--accent-secondary)" }}>Android App</p>
                    <h3 className="mt-1 text-[20px] sm:text-[22px] font-semibold" style={{ fontFamily: "var(--font-serif)" }}>手机扫码下载安装</h3>
                    <p className="mt-2 text-[14px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                      用手机相机或浏览器扫描右侧二维码，直接下载 Cadence {ANDROID_APK_VERSION} 安装包。支持离线下载与后台播放。
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full px-2.5 py-1 text-[12px] font-semibold" style={{ background: "var(--accent-soft)", color: "var(--accent-primary)" }}>v{ANDROID_APK_VERSION}</span>
                </div>
                <div className="mt-6 flex flex-col sm:flex-row items-center gap-5">
                  <div className="rounded-2xl p-3" style={{ background: "#fff", border: "1px solid var(--border-subtle)" }}>
                    <img
                      src="/downloads/android-apk-qr.png"
                      alt="扫描下载 Cadence Android 安装包"
                      width={168}
                      height={168}
                      className="size-[148px] sm:size-[168px] block"
                      decoding="async"
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-3 text-center sm:text-left">
                    <p className="text-[13px] leading-relaxed" style={{ color: "var(--text-muted)" }}>
                      扫码后会开始下载 APK。若手机无法扫码，也可点击下方链接直接下载。
                    </p>
                    <a
                      href={ANDROID_APK_URL}
                      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-[14px] font-semibold transition-transform active:scale-[0.98]"
                      style={{ background: "var(--accent-primary)", color: "var(--accent-on-primary)" }}
                    >
                      直接下载 APK
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5M5 21h14" /></svg>
                    </a>
                    <ul className="space-y-1.5 text-[13px]" style={{ color: "var(--text-secondary)" }}>
                      {["进入后先登录，再看学习内容", "离线下载音视频", "锁屏后台继续播放"].map((t) => (
                        <li key={t} className="inline-flex w-full items-center justify-center sm:justify-start gap-1.5"><span style={{ color: "var(--status-success)" }}><CheckIcon /></span>{t}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>

              {/* Windows */}
              <div className="rounded-2xl p-6 sm:p-7 flex flex-col" style={{ background: "var(--bg-elevated)", border: "1px solid var(--border-subtle)", boxShadow: "var(--shadow-card)" }}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[13px] font-semibold tracking-wide" style={{ color: "var(--accent-secondary)" }}>Windows 桌面版</p>
                    <h3 className="mt-1 text-[20px] sm:text-[22px] font-semibold" style={{ fontFamily: "var(--font-serif)" }}>点击下载安装包</h3>
                    <p className="mt-2 text-[14px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                      适用于 Windows 64 位。解压后运行即可，大屏阅读与精听更舒适。打开后需登录账号。
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full px-2.5 py-1 text-[12px] font-semibold" style={{ background: "var(--accent-soft)", color: "var(--accent-primary)" }}>v{WINDOWS_ZIP_VERSION}</span>
                </div>
                <div className="mt-8 flex flex-1 flex-col justify-center gap-4">
                  <div className="rounded-2xl p-5 flex items-center gap-4" style={{ background: "var(--bg-canvas)", border: "1px solid var(--border-subtle)" }}>
                    <span className="inline-grid size-12 place-items-center rounded-2xl shrink-0" style={{ background: "var(--accent-soft)", color: "var(--accent-primary)" }} aria-hidden="true">
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M3 5.5 10.5 4.4v7.1H3V5.5Zm0 13 7.5 1.1v-7.1H3v6Zm8.2 1.2L21 21V12.5H11.2v7.2Zm0-15.4V11H21V3L11.2 4.3Z"/></svg>
                    </span>
                    <div className="min-w-0">
                      <p className="text-[15px] font-semibold">Cadence-0.1.0-win-x64.zip</p>
                      <p className="mt-0.5 text-[13px]" style={{ color: "var(--text-muted)" }}>约 345 MB · 免安装绿色包</p>
                    </div>
                  </div>
                  <a
                    href={WINDOWS_ZIP_URL}
                    className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 text-[15px] font-semibold transition-transform active:scale-[0.98]"
                    style={{ background: "var(--accent-primary)", color: "var(--accent-on-primary)" }}
                  >
                    下载 Windows 版
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5M5 21h14" /></svg>
                  </a>
                  <ul className="space-y-1.5 text-[13px]" style={{ color: "var(--text-secondary)" }}>
                    {["打开后先进入登录页", "与网页、手机进度同步", "本地媒体缓存，听读更稳"].map((t) => (
                      <li key={t} className="inline-flex items-center gap-1.5"><span style={{ color: "var(--status-success)" }}><CheckIcon /></span>{t}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>

            <div className="mt-10 grid lg:grid-cols-2 gap-10 lg:gap-14 items-center">
              <div>
                <SectionHeading eyebrow="移动优先体验" title="为碎片时间而设计" lead="地铁上、排队时、睡前十分钟，打开就能接着上一句继续。" />
                <div className="mt-8 grid sm:grid-cols-2 gap-4">
                  {[
                    ["右侧单手快捷操作栏", "循环、上一句、下一句、倍速、译文，拇指可及，不挡文本。"],
                    ["离线下载", "提前下载音视频，没网也能完整学习。"],
                    ["后台播放", "锁屏、切到别的 App，听力不中断。"],
                    ["跨设备云端同步", "手机上听到哪，电脑上就从哪继续。"],
                  ].map(([title, body]) => (
                    <div key={title} className="rounded-2xl p-5" style={{ background: "var(--bg-canvas)", border: "1px solid var(--border-subtle)" }}>
                      <p className="text-[15px] font-semibold">{title}</p>
                      <p className="mt-1.5 text-[14px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>{body}</p>
                    </div>
                  ))}
                </div>
              </div>
              <div className="flex justify-center">
                <div className="w-[260px] sm:w-[280px] rounded-[38px] p-2.5" style={{ background: "var(--text-primary)", boxShadow: "var(--shadow-book)" }}>
                  <div className="rounded-[30px] overflow-hidden" style={{ background: "var(--bg-canvas)" }}>
                    <div className="h-7 flex items-center justify-center"><span className="h-1.5 w-16 rounded-full" style={{ background: "var(--border-strong)" }} /></div>
                    <div className="px-3 pb-3">
                      <p className="text-[11px] font-semibold" style={{ color: "var(--accent-secondary)" }}>分级小说 · 第 3 册</p>
                      <p className="text-[13px] font-semibold" style={{ fontFamily: "var(--font-serif)" }}>Chapter 12</p>
                      <div className="mt-2 flex gap-2">
                        <div className="flex-1 space-y-2 text-[11.5px] leading-snug" style={{ fontFamily: "var(--font-reading)" }}>
                          <p style={{ color: "var(--text-secondary)" }}>The rain had stopped by the time she reached the station.</p>
                          <p className="rounded-lg p-1.5" style={{ background: "var(--accent-soft)", color: "var(--text-primary)" }}>She paused, wondering whether he would still be waiting.</p>
                          <p style={{ color: "var(--text-secondary)" }}>A train pulled in, and the platform filled with noise.</p>
                          <p style={{ color: "var(--text-muted)" }}>她停下脚步，想着他是否还在等。</p>
                        </div>
                        <div className="w-10 flex flex-col gap-1.5">
                          {["循环", "上句", "下句", "1.0×", "译"].map((l, i) => (
                            <span key={l} className="rounded-lg py-1.5 text-center text-[11px] font-medium" style={i === 0 ? { background: "var(--accent-primary)", color: "var(--accent-on-primary)" } : { background: "var(--bg-subtle)", color: "var(--text-secondary)" }}>{l}</span>
                          ))}
                        </div>
                      </div>
                      <div className="mt-3 rounded-xl p-2 flex items-center gap-2" style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}>
                        <span className="inline-grid size-7 place-items-center rounded-full text-[11px]" style={{ background: "var(--accent-primary)", color: "var(--accent-on-primary)" }}>❚❚</span>
                        <div className="flex-1"><div className="h-1 rounded-full" style={{ background: "var(--bg-subtle)" }}><div className="h-1 w-1/2 rounded-full" style={{ background: "var(--accent-primary)" }} /></div></div>
                        <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>已下载</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="scroll-mt-20 mx-auto max-w-[860px] px-4 sm:px-6 py-16 sm:py-24">
          <SectionHeading center eyebrow="常见问题" title="开始之前，你可能想知道" />
          <div className="mt-10 space-y-3">
            {FAQS.map((f) => (
              <details key={f.q} className="group rounded-2xl px-5 py-1" style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}>
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 text-[15.5px] font-medium [&::-webkit-details-marker]:hidden">
                  {f.q}
                  <span aria-hidden="true" className="text-[18px] transition-transform group-open:rotate-45" style={{ color: "var(--text-muted)" }}>+</span>
                </summary>
                <p className="pb-4 text-[14.5px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* Closing CTA */}
        <section className="px-4 sm:px-6 pb-16 sm:pb-24">
          <div className="mx-auto max-w-[1180px] rounded-[28px] px-6 py-12 sm:py-16 text-center" style={{ background: "var(--accent-primary)", color: "var(--accent-on-primary)" }}>
            <h2 className="text-[26px] sm:text-[34px] leading-tight font-semibold" style={{ fontFamily: "var(--font-serif)" }}>今天，从听懂一句开始。</h2>
            <p className="mt-3 text-[15px] sm:text-base opacity-85">登录后接着你的进度，或用邀请码创建账号。</p>
            <Link to={loginHref} className="mt-8 inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-7 text-[15px] font-semibold transition-transform active:scale-[0.98]" style={{ background: "var(--accent-on-primary)", color: "var(--accent-primary)" }}>
              登录进入 Cadence
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t" style={{ borderColor: "var(--border-subtle)" }}>
        <div className="mx-auto max-w-[1180px] px-4 sm:px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-3 text-[13px]" style={{ color: "var(--text-muted)", paddingBottom: "max(2rem, env(safe-area-inset-bottom))" }}>
          <div className="flex items-center gap-2"><BrandLogo size={20} /><span>Cadence · 在真实语境里学英语</span></div>
          <span>© {new Date().getFullYear()} Cadence</span>
        </div>
      </footer>
    </div>
  );
}
