import { useMemo, useSyncExternalStore } from "react";
import { QueryObserver, useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ReviewerApi, type Decision, type ReviewCase, type ReviewPendingItem, type Reviewer } from "~/api/astrobox/reviewer";
import { loadAccountState } from "~/logic/account/store";
import {
  changeDraft,
  clearSentDraft,
  getPendingItems,
  MAX_PENDING_CHANGES,
  reviewDraftKey,
  type ReviewDraft,
} from "./reviewerState";
import { reviewerCaseKey } from "./useReviewerCase";

// The request and its undo action can both outlive the detail view. Never use the
// currently displayed PR, or let an old response change the next dispatch banner.
export function useReviewDecision(actor: Reviewer, pr: number, sha: string) {
  const client = useQueryClient();
  const key = reviewerCaseKey(actor.id, pr, sha);
  const draftKey = reviewDraftKey(actor.id, pr);
  const mutationKey = ["review-decision", actor.id, pr];
  const pending = useIsMutating({ mutationKey: [...mutationKey, "send"] }) > 0;
  // Controlled inputs need synchronous notifications. useQuery batches observer
  // callbacks, which would revert rapid keystrokes before the next render.
  const observer = useMemo(() => new QueryObserver<ReviewDraft>(client, {
    queryKey: reviewDraftKey(actor.id, pr),
    initialData: { text: "", sha: "" },
    enabled: false,
    gcTime: 30 * 60_000,
  }), [client, actor.id, pr]);
  const draft = useSyncExternalStore(observer.subscribe, () => observer.getCurrentResult().data!);
  const text = draft.text;
  const previousVersion = !!text && draft.sha !== sha;
  const setText = (value: string | ((prev: string) => string)) =>
    client.setQueryData<ReviewDraft>(draftKey, (old) => changeDraft(old, sha, value));
  const clearDraft = (sent: ReviewDraft) => client.setQueryData<ReviewDraft>(draftKey, (old) => clearSentDraft(old, sent));
  const refresh = () => {
    void client.invalidateQueries({ queryKey: key, exact: true });
    for (const name of ["reviewer-hub", "reviewer-overview", "reviewer-audit"]) {
      void client.invalidateQueries({ queryKey: [name] });
    }
  };
  const undo = useMutation({
    mutationKey: [...mutationKey, "withdraw"],
    retry: false,
    networkMode: "always",
    mutationFn: async (id: string) => {
      if (loadAccountState().astrobox?.username !== actor.name) throw new Error("账号已变更，请切回原账号");
      return ReviewerApi.withdraw(pr, sha, id);
    },
    onMutate: (id) => {
      toast.dismiss(id);
      return toast.loading(`#${pr} 正在撤回…`);
    },
    onSuccess: ({ draft: restored }, decisionId, id) => {
      client.setQueryData<ReviewCase>(key, (current) => {
        if (!current) return current;
        const nextList = getPendingItems(current).filter((item) => item.id !== decisionId);
        return {
          ...current,
          pending: nextList[0],
          pendingList: nextList,
        };
      });
      if (restored) setText((current) => current || restored);
      toast.success(`#${pr} 已撤回`, { id });
    },
    onError: (error, _, id) => {
      toast.error(`#${pr} 未确认撤回，请检查审核记录`, { id, description: error.message });
    },
    onSettled: refresh,
  });

  const withdraw = (id: string) => {
    if (!client.isMutating({ mutationKey: [...mutationKey, "withdraw"] })) undo.mutate(id);
  };
  const submit = useMutation({
    mutationKey: [...mutationKey, "send"],
    retry: false,
    networkMode: "always",
    mutationFn: async ({ action, label }: { action: Decision; label: string }) => {
      const sentDraft = draft;
      const submittedText = sentDraft.text.trim();
      let undoRequested = false;
      const sending = toast.loading(`#${pr} 正在提交「${label}」…`, {
        action: {
          label: "撤回",
          onClick: (event) => {
            event.preventDefault();
            undoRequested = true;
            toast.loading(`#${pr} 等待提交结果后撤回…`, { id: sending, action: undefined });
          },
        },
      });
      try {
        const { receipt } = await ReviewerApi.act(pr, sha, action, submittedText);
        if (!receipt) throw new Error("未收到撤回凭据，请检查审核记录");
        clearDraft(sentDraft);
        if (undoRequested) {
          withdraw(receipt.id);
          return false;
        }
        const entry: ReviewPendingItem = {
          id: receipt.id,
          action,
          due: receipt.due,
          mine: true,
          name: actor.name,
          state: "waiting",
          reason: action === "changes" ? submittedText : undefined,
        };
        // A confirmed receipt releases this claim. Keep "changes" enabled when queueing
        // multiple change requests so reviewers can submit several items back-to-back.
        client.setQueryData<ReviewCase>(key, (current) => {
          if (!current) return current;
          const prevList = getPendingItems(current);
          const nextList = action === "changes" ? [...prevList, entry] : [entry];
          const canContinueChanges =
            action === "changes" &&
            current.allowed.includes("changes") &&
            nextList.filter((item) => item.action === "changes").length < MAX_PENDING_CHANGES;
          return {
            ...current,
            claim: null,
            allowed: canContinueChanges ? ["changes"] : [],
            pending: nextList[0],
            pendingList: nextList,
          };
        });
        toast.success(`#${pr}「${label}」已排队`, {
          id: receipt.id,
          description:
            action === "changes"
              ? `预计 ${new Date(receipt.due).toLocaleTimeString()} 依次提交至 GitHub，可继续提交下一条`
              : `预计 ${new Date(receipt.due).toLocaleTimeString()} 提交至 GitHub`,
          duration: Math.min(30_000, Math.max(1000, receipt.due - receipt.serverNow)),
          action: { label: "撤回", onClick: () => withdraw(receipt.id) },
        });
        // A reviewer may have started another comment while waiting for the receipt.
        return !client.getQueryData<ReviewDraft>(draftKey)?.text.trim();
      } finally {
        toast.dismiss(sending);
      }
    },
    onError: (error) => toast.error(`#${pr} 未确认提交结果，请检查审核记录`, { description: error.message }),
    onSettled: refresh,
  });
  const send = (action: Decision, label: string, onConfirmed?: () => void) => {
    if (client.isMutating({ mutationKey: [...mutationKey, "send"] })) return;
    // Per-call callbacks detach with the keyed reviewer panel. A late receipt
    // still updates the original draft and undo toast, but cannot navigate.
    submit.mutate({ action, label }, {
      onSuccess: (advance) => {
        if (advance && action === "changes") onConfirmed?.();
      },
    });
  };
  return { text, setText, previousVersion, pending, send, withdraw };
}
