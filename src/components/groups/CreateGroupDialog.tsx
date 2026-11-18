"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { Button, Dialog, IconPlus } from "@/components/ui";
import { t } from "@/i18n";

import CreateGroupForm from "./CreateGroupForm";

/**
 * Create-group modal host (Direction B groups home, DEC-2026-11-18-B):
 * the permanent create-group form card is gone from /app; a primary
 * «ساخت گروه جدید» button opens the ONE CreateGroupForm inside a
 * Dialog — the same pattern as the add-expense modal. On success the
 * form calls back here: the modal closes and navigation to the new
 * group happens, exactly as the old inline form behaved. The form is
 * mounted only while the dialog is open, so every open starts clean.
 *
 * The groups EmptyState CTA opens the same dialog by dispatching
 * OPEN_CREATE_GROUP_EVENT on window — the host owns the open state.
 */
export const OPEN_CREATE_GROUP_EVENT = "dong:open-create-group";

export default function CreateGroupDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onOpenRequest = () => setOpen(true);
    window.addEventListener(OPEN_CREATE_GROUP_EVENT, onOpenRequest);
    return () => window.removeEventListener(OPEN_CREATE_GROUP_EVENT, onOpenRequest);
  }, []);

  const onSuccess = useCallback(
    (groupId: string) => {
      setOpen(false);
      router.push(`/app/groups/${groupId}`);
    },
    [router],
  );

  return (
    <>
      <Button type="button" size="lg" className="w-full sm:w-auto" onClick={() => setOpen(true)}>
        <IconPlus className="size-5" />
        {t("groups.createNew")}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t("groups.create")}>
        {open ? <CreateGroupForm onSuccess={onSuccess} /> : null}
      </Dialog>
    </>
  );
}

/** EmptyState CTA: asks the page's CreateGroupDialog host to open —
 *  same modal, no second form, no anchor scrolling. */
export function CreateGroupCta() {
  return (
    <Button
      type="button"
      size="sm"
      onClick={() => window.dispatchEvent(new Event(OPEN_CREATE_GROUP_EVENT))}
    >
      <IconPlus className="size-4" />
      {t("groups.create")}
    </Button>
  );
}
