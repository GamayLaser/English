type SpacebarMediaHandler = () => boolean;

const handlers: Array<{ id: symbol; fn: SpacebarMediaHandler }> = [];

/**
 * Registers a custom media toggle handler (e.g., off-DOM `new Audio()` players).
 * Handlers run from most recently registered to oldest; returning `true` consumes the Spacebar press.
 */
export function registerSpacebarMedia(fn: SpacebarMediaHandler): () => void {
  const id = Symbol("spacebar-media");
  handlers.push({ id, fn });
  return () => {
    const idx = handlers.findIndex((item) => item.id === id);
    if (idx !== -1) handlers.splice(idx, 1);
  };
}

function isEditableOrInteractiveInput(target: EventTarget | null): boolean {
  const el =
    target instanceof HTMLElement
      ? target
      : document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el.closest('[contenteditable="true"], [role="textbox"]')) return true;
  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = (el as HTMLInputElement).type?.toLowerCase();
    return type !== "range";
  }
  return false;
}

function toggleElement(media: HTMLMediaElement): void {
  if (media.paused || media.ended) {
    void media.play().catch(() => {});
  } else {
    media.pause();
  }
}

function findPrimaryDomMedia(): HTMLMediaElement | null {
  const list = Array.from(document.querySelectorAll<HTMLMediaElement>("video, audio")).filter(
    (m) => m.isConnected && Boolean(m.currentSrc || m.src),
  );
  if (!list.length) return null;
  return list.find((m) => !m.paused && !m.ended) ?? list[0];
}

/**
 * Installs a window-level capture listener so Spacebar toggles play/pause for active video/audio anywhere on the page.
 */
export function installGlobalSpacebarPlayback(): () => void {
  let suppressNextKeyup = false;

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.code !== "Space" && e.key !== " ") return;
    if (e.defaultPrevented || e.isComposing || e.repeat) return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (isEditableOrInteractiveInput(e.target)) return;
    if (e.target instanceof Element && e.target.closest('[role="button"], button, a')) return;
    if (document.querySelector('[aria-modal="true"], [role="dialog"]')) return;

    for (let i = handlers.length - 1; i >= 0; i--) {
      if (handlers[i].fn()) {
        e.preventDefault();
        e.stopPropagation();
        suppressNextKeyup = true;
        return;
      }
    }

    const domMedia = findPrimaryDomMedia();
    if (!domMedia) return;

    e.preventDefault();
    e.stopPropagation();
    suppressNextKeyup = true;
    toggleElement(domMedia);
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (!suppressNextKeyup) return;
    if (e.code !== "Space" && e.key !== " ") return;
    suppressNextKeyup = false;
    e.preventDefault();
    e.stopPropagation();
  };

  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  return () => {
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
  };
}
