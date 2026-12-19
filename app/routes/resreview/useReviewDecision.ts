import { useMemo, useSyncExternalStore } from "react";
import { QueryObserver, useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ReviewerApi, type Decision, type ReviewCase, type Reviewer } from "~/api/astrobox/reviewer";
import { loadAccountState } from "~/logic/account/store";
import { changeDraft, clearSentDraft, reviewDraftKey, type ReviewDraft } from "./reviewerState";
import { reviewerCaseKey } from "./useReviewerCase";

// The request and its undo action can both outlive the detail view. Never use the
// currently displayed PR, or let an old response change the next dispatch banner.
export function useReviewDecision(actor: Reviewer, pr: number, sha: string) {
  const client = useQueryClient();
  const key = reviewerCaseKey(actor.id, pr, sha);
  const draftKey = reviewDraftKey(actor.id, pr);
  const mutationKey = ["review-decision", actor.id, pr];
  const pending = useIsMutating({ mutationKey }) > 0;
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
  const clearDraft = () => client.setQueryData<ReviewDraft>(draftKey, (old) => clearSentDraft(old, draft));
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
    onSuccess: ({ draft }, decisionId, id) => {
      client.setQueryData<ReviewCase>(key, (current) =>
        current?.pending?.id === decisionId ? { ...current, pending: undefined } : current,
      );
      if (draft) setText((current) => current || draft);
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
        const { receipt } = await ReviewerApi.act(pr, sha, action, text);
        if (!receipt) throw new Error("未收到撤回凭据，请检查审核记录");
        clearDraft();
        if (undoRequested) {
          withdraw(receipt.id);
          return;
        }
        // A confirmed receipt releases this claim. Enable the next dispatch
        // immediately while the full audit history refreshes in the background.
        client.setQueryData<ReviewCase>(key, (current) => current && ({
          ...current,
          claim: null,
          allowed: [],
          pending: { id: receipt.id, action, due: receipt.due, mine: true, name: actor.name, state: "waiting" },
        }));
        toast.success(`#${pr}「${label}」已排队`, {
          id: receipt.id,
          description: `预计 ${new Date(receipt.due).toLocaleTimeString()} 提交至 GitHub`,
          duration: Math.min(30_000, Math.max(1000, receipt.due - receipt.serverNow)),
          action: { label: "撤回", onClick: () => withdraw(receipt.id) },
        });
      } finally {
        toast.dismiss(sending);
      }
    },
    onError: (error) => toast.error(`#${pr} 未确认提交结果，请检查审核记录`, { description: error.message }),
    onSettled: refresh,
  });
  const send = (action: Decision, label: string) => {
    if (!client.isMutating({ mutationKey })) submit.mutate({ action, label });
  };
  return { text, setText, previousVersion, pending, send, withdraw };
}
