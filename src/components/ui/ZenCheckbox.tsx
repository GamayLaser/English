/** Theme-aligned checkbox (avoids default blue / stark white unchecked box in dark mode). */
export function ZenCheckbox({
  checked,
  onChange,
  disabled,
  className = "",
  "aria-label": ariaLabel,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative grid size-5 shrink-0 place-items-center rounded-md border transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 after:content-[''] after:absolute after:-inset-2 ${className}`}
      style={{
        borderColor: checked ? "var(--accent-primary)" : "var(--border-strong)",
        background: checked ? "var(--accent-primary)" : "var(--bg-subtle)",
        color: checked ? "var(--accent-on-primary)" : "transparent",
      }}
    >
      {checked && (
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20 6 9 17l-5-5" />
        </svg>
      )}
    </button>
  );
}