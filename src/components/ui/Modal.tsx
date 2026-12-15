import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import type { ReactNode } from "react";
import type { ThemeColors } from "../../types";
import { useCadenceDismiss } from "../../features/navigation/cadenceBackStack";

export default function Modal({
  open,
  onClose,
  label,
  c,
  children,
  maxWidthClassName = "sm:max-w-lg",
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  c: ThemeColors;
  children: ReactNode;
  /** Max width on `sm` and up; mobile bottom sheet stays edge-to-edge. */
  maxWidthClassName?: string;
}) {
  const desktopMaxWidth =
    maxWidthClassName.startsWith("max-w-") && !maxWidthClassName.startsWith("sm:")
      ? maxWidthClassName.replace(/^max-w-/, "sm:max-w-")
      : maxWidthClassName;
  void c;
  useCadenceDismiss(open, onClose);
  const titleId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const lastFocused = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    lastFocused.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const focusable = [...panel.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      )].filter((el) => !el.hasAttribute("disabled"));
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    const frame = window.requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const focusable = panel.querySelector<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      );
      (focusable ?? panel).focus();
    });

    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      lastFocused.current?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center p-0 sm:items-center sm:p-4"
      role="presentation"
    >
      <button
        type="button"
        className="absolute inset-0 cursor-default backdrop-blur-[2px]"
        style={{ background: "rgba(15, 23, 42, 0.35)" }}
        aria-label="关闭"
        onClick={onClose}
      />
      <section
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-label={label}
        className={`relative max-h-[min(92vh,720px)] w-full max-w-none overflow-x-hidden overflow-y-auto rounded-t-2xl rounded-b-none border-x-0 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] zen-card zen-modal sm:rounded-2xl sm:border-x sm:p-6 ${desktopMaxWidth}`}
      >
        {children}
      </section>
    </div>,
    document.body
  );
}
