"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { t } from "@/i18n";

import { IconClose } from "./icons";

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  /** Heading shown at the top of the panel (also its accessible name). */
  title: ReactNode;
  children: ReactNode;
  /** Extra classes for the panel (e.g. a wider max-width). */
  className?: string;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Modal dialog primitive (Fixes 2026-11-17): token-styled panel over a
 * dimmed backdrop, rendered in a portal so no ancestor's overflow or
 * stacking context can clip it. ESC and a backdrop click close it; while
 * open, body scroll is locked and Tab focus cycles inside the panel;
 * focus moves in on open and returns to the opener on close. The panel
 * caps at 90dvh and scrolls internally, so long forms (the itemized
 * expense form) stay usable on small phones. RTL is inherited from the
 * document (dir=rtl on <html>).
 */
export default function Dialog({ open, onClose, title, children, className = "" }: DialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const previouslyFocused = document.activeElement as HTMLElement | null;

    // Lock body scroll while the dialog is up.
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    // Move focus into the dialog: first focusable control, else the panel.
    const focusables = () =>
      panel ? Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)) : [];
    (focusables()[0] ?? panel)?.focus({ preventScroll: true });

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab" || !panel) return;
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
      previouslyFocused?.focus?.({ preventScroll: true });
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-overlay"
        onClick={() => onCloseRef.current()}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : undefined}
        tabIndex={-1}
        className={`relative flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-card border border-border bg-surface shadow-card outline-none sm:rounded-card ${className}`.trim()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <h2 className="text-base font-semibold">{title}</h2>
          <button
            type="button"
            aria-label={t("common.close")}
            onClick={() => onCloseRef.current()}
            className="flex size-8 shrink-0 items-center justify-center rounded-control text-muted hover:bg-surface-raised hover:text-foreground"
          >
            <IconClose className="size-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-4 py-4">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
