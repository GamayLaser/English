import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation } from "react-router";
import { useCadenceDismiss } from "../navigation/cadenceBackStack";
import { CloseIcon } from "../../components/ui/navigationIcons";
import { sleepOptions, setSleepTimer, timerLabel, timerMode, subscribeTimer } from "./sleepTimer";

export function SleepButton({ route }: { route?: string }) {
  const { pathname } = useLocation();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const label = useSyncExternalStore(subscribeTimer, timerLabel);
  const mode = useSyncExternalStore(subscribeTimer, timerMode);
  const section = (route ?? pathname).split("?")[0];
  const ending = section === "/reading" ? "本章结束时" : section === "/articles" ? "本篇结束时" : ["/shows", "/voa", "/podcasts"].includes(section) ? "本集结束时" : "本课结束时";
  useCadenceDismiss(open, () => dialog.current?.close());
  useEffect(() => { if (open) dialog.current?.showModal(); }, [open]);
  return <>
    <button type="button" aria-label="定时停止播放" aria-haspopup="dialog" aria-expanded={open}
      onClick={()=>setOpen(true)}
      className={`reader-tool-action zen-tool-chip grid shrink-0 place-items-center rounded-xl px-2 text-xs font-medium tabular-nums ${mode ? "bg-info-dim text-accent" : "bg-[var(--bg-subtle)]"}`}>{label}</button>
    {open && <dialog ref={dialog} aria-label="定时停止播放" onClose={()=>setOpen(false)}
      onClick={e=>{ if (e.target === e.currentTarget) dialog.current?.close(); }}
      className="fixed inset-x-0 top-auto bottom-0 m-auto mb-0 max-h-[90dvh] w-full max-w-md rounded-t-3xl bg-card text-inherit shadow-xl backdrop:bg-black/40 lg:inset-0 lg:my-auto lg:rounded-2xl">
      <div className="px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        <div className="flex items-center justify-between"><h2 className="text-base font-semibold">定时停止播放</h2>
          <button type="button" className="zen-icon-button size-11" aria-label="关闭定时菜单" onClick={()=>dialog.current?.close()}><CloseIcon size={18} /></button></div>
        {sleepOptions.map(item=><button key={item} type="button" aria-pressed={mode===item}
          className="flex min-h-12 w-full items-center justify-between border-b border-border-sub text-sm aria-pressed:font-semibold aria-pressed:text-accent"
          onClick={()=>{setSleepTimer(item);dialog.current?.close();}}>
          {item==="end" ? ending : item+" 分钟"}{mode===item && (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M20 6 9 17l-5-5" />
            </svg>
          )}
        </button>)}
        {mode!==0 && <button type="button" className="mt-3 h-11 w-full rounded-xl bg-info-dim text-sm text-accent"
          onClick={()=>{setSleepTimer(0);dialog.current?.close();}}>取消定时</button>}
      </div>
    </dialog>}
  </>;
}
