import { levels, type ReviewEvent } from "~/api/astrobox/reviewer";
import { UserDisplayName } from "~/components/UserDisplayName";

export const labels: Record<string, string> = {
  verifyAuthor: "已忽略第一作者身份问题",
  revokeAuthor: "已撤销忽略",
  resolveEscalation: "完成复核",
  report: "登记事故",
  resolve: "处理完成",
  void: "撤销登记",
  escalate: "请求复核",
  deferToAuthor: "退回等待作者",
  staleWarn: "5天未跟进预警",
  staleClose: "超7天自动关闭",
  poll: "发起公投",
  endPoll: "结束公投",
  vote: "投票",
  assign: "指定审核员",
  lock: "暂停审核",
  unlock: "解除锁定",
  approve: "通过",
  reject: "拒绝",
  changes: "要求修改",
  abstain: "保留意见",
  cancel: "撤销",
  veto: "否决并锁定",
  expedite: "立即执行",
  cancelled: "已撤销",
  overruled: "被否决",
  outdated: "版本已更新",
  expired: "已过期",
  sent: "提交仓库校验",
  executing: "仓库执行中",
  success: "仓库已执行",
  failure: "执行失败",
  partial: "部分成功，请核对仓库",
};

export function History({
  items,
  scrollable = true,
}: {
  items: (ReviewEvent & { pr?: number })[];
  /** 独立页面里关闭内部滚动，让内容跟随整页滚动；嵌入面板时保持原样。 */
  scrollable?: boolean;
}) {
  return (
    <div
      className={
        scrollable
          ? "max-h-64 divide-y divide-white/10 overflow-y-auto"
          : "divide-y divide-white/10"
      }
    >
      {items.length === 0 && <p className="text-sm text-white/60">暂无记录</p>}
      {items.map((item, i) => (
        <div key={i} className="py-2 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            {item.pr && <span>#{item.pr}</span>}
            <strong>
              <UserDisplayName username={item.name} />
            </strong>
            <span>{labels[item.action] ?? item.action}</span>
            <span className="text-xs text-white/50">
              {levels[item.level]} · {item.sha.slice(0, 8)} · {new Date(item.at).toLocaleString()}
            </span>
          </div>
          <div className="whitespace-pre-wrap break-all">
            {["vote", "success", "partial"].includes(item.action)
              ? (labels[item.text] ?? item.text)
              : item.text}
          </div>
        </div>
      ))}
    </div>
  );
}
