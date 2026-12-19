import { useLayoutEffect, useRef, type ReactNode } from "react";
import { X, type LucideIcon } from "lucide-react";

export function IconButton({
  icon: Icon,
  label,
  onClick,
  className = "",
  disabled = false,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={"icon " + className}
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon aria-hidden />
    </button>
  );
}

export function Sheet({
  title,
  children,
  drawer = false,
  close,
  disabled = false,
}: {
  title: string;
  children: ReactNode;
  drawer?: boolean;
  close: () => void;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement as HTMLElement | null;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-initial]")?.focus();
    return () => {
      dialog.close();
      previous?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={drawer ? "drawer" : ""}
      aria-labelledby="sheet-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!disabled) close();
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget || disabled) return;
        const { left, right, top, bottom } =
          e.currentTarget.getBoundingClientRect();
        if (
          e.clientX < left ||
          e.clientX > right ||
          e.clientY < top ||
          e.clientY > bottom
        )
          close();
      }}
    >
      <div className="sheet">
        <div className="sheet-head row between">
          <h2 id="sheet-title">{title}</h2>
          <IconButton
            icon={X}
            label="Close"
            onClick={close}
            disabled={disabled}
          />
        </div>
        {children}
      </div>
    </dialog>
  );
}
