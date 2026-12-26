import type { ContentState, MixPolicyConfig, RecommendationEligibility, RiskLevel } from "~/api/astrobox/feed";

export const CONTENT_KIND_LABELS: Record<string, string> = {
  resource: "资源",
  plugin: "插件",
  article: "专题文章",
  event: "活动",
  note: "社区笔记",
};

export const RESOURCE_TYPE_LABELS: Record<string, string> = {
  quick_app: "快应用",
  watchface: "表盘",
  res_pack: "资源包",
  canopus: "Canopus 扩展",
  series: "作品系列",
  app: "应用",
  firmware: "固件",
};

export const CONTENT_STATE_LABELS: Record<string, string> = {
  active: "正常公开",
  limited: "限量分发",
  unlisted: "仅直链可见",
  pending_review: "待审核",
  removed: "已下架/移出",
  expired: "已过期",
  draft: "草稿",
  stale: "待更新",
  unavailable: "不可用",
  hidden: "已隐藏",
};

export const RECOMMENDATION_LABELS: Record<string, string> = {
  eligible: "正常推荐",
  limited: "限量推荐",
  blocked: "移出推荐池",
};

export const RISK_LEVEL_LABELS: Record<string, string> = {
  R0: "正常 (R0)",
  R1: "质量限制 (R1)",
  R2: "待人工复核 (R2)",
  R3: "高风险隐藏 (R3)",
  R4: "安全违规下架 (R4)",
};

export const SURFACE_LABELS: Record<string, string> = {
  home: "首页为你推荐",
  following: "关注动态",
  theme: "主题与榜单",
  related: "相似资源",
  search: "站内搜索",
  personalized: "个性化推荐",
  editorial: "编辑精选位",
  detail: "内容详情页",
};

export const LANE_LABELS: Record<string, string> = {
  main: "个性化主路",
  personalized: "个性化主路",
  fresh: "近30天新品",
  community: "社区高质",
  explore: "探索发现",
  editorial: "编辑精选",
  all: "全部来源",
};

export const REASON_CODE_LABELS: Record<string, string> = {
  device_match: "匹配当前设备",
  possible_device_match: "可能适配设备",
  similar_content: "内容相似",
  interest_match: "符合近期兴趣",
  preferred_author: "常看作者",
  following_author: "关注的作者",
  new_release: "近期发布",
  trending_in_source: "同类热门",
  editorial_selection: "编辑精选",
  community_active: "社区讨论活跃",
  promoted_content: "运营/作者推广",
  discover: "探索位推荐",
};

export const CASE_STATUS_LABELS: Record<string, string> = {
  open: "待处理",
  triaged: "已分诊",
  in_review: "审核中",
  appealed: "创作者申诉中",
  actioned: "已处置",
  dismissed: "已驳回",
};

export const CASE_SEVERITY_LABELS: Record<string, string> = {
  critical: "紧急",
  high: "高",
  medium: "中",
  low: "低",
};

export const CASE_SOURCE_LABELS: Record<string, string> = {
  user_report: "用户举报",
  automated_check: "自动检查",
  review: "审核发现",
  creator_appeal: "创作者申诉",
};

export const POLICY_STATUS_LABELS: Record<string, string> = {
  active: "生效中",
  approved: "历史版本",
  rolled_back: "已回滚",
  draft: "草稿",
  expired: "已过期",
  running: "运行中",
  paused: "已暂停",
  stopped: "已停止",
  completed: "已完成",
};

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  "content.state_transition": "修改内容治理状态",
  "case.assign": "认领治理案件",
  "case.actioned": "结案并处置",
  "case.dismissed": "驳回治理案件",
  "case.appeal": "创作者提交申诉",
  "policy.publish": "发布推荐策略",
  "policy.rollback": "回滚推荐策略",
  "experiment.create": "启动灰度实验",
  "experiment.stop": "紧急停止实验",
  "report.resolve": "处理用户举报",
  "creator.promotion.create": "创作者发起推广",
  "creator.promotion.cancel": "创作者取消推广",
};

export const HINT_SEVERITY_LABELS: Record<string, string> = {
  high: "重要",
  warn: "建议优化",
  info: "提示",
};

export const JOB_KIND_LABELS: Record<string, string> = {
  official: "官方目录同步",
  devices: "设备列表同步",
  detail: "资源详情抓取",
  enrich: "AI 标签标注",
  "enrichment-scan": "AI 标注扫描",
  reviews: "评论摘要生成",
  stats: "统计与热度刷新",
  "profile-seed": "画像初始化",
  retag: "词典标签重算",
};

export const GOVERNANCE_REASON_OPTIONS: Array<{
  code: string;
  label: string;
  defaultNote: string;
}> = [
  {
    code: "quality_metadata",
    label: "封面、标题或简介质量不足",
    defaultNote: "当前封面或简介信息不够完整清晰，建议补充高质量截图与功能说明后申请恢复。",
  },
  {
    code: "device_compatibility",
    label: "适配设备有误或安装频繁失败",
    defaultNote: "检测到部分设备安装失败率偏高或适配标记不准确，请核对支持型号与安装包后再试。",
  },
  {
    code: "copyright_or_plagiarism",
    label: "疑似侵权、未授权搬运或重复作品",
    defaultNote: "该内容涉及版权争议或重复搬运，已暂停推荐分发，请提供原创/授权证明进行申诉。",
  },
  {
    code: "inappropriate_content",
    label: "包含敏感、误导或不当内容",
    defaultNote: "该内容存在社区规范风险，已限制展示，请按平台审核规范整改。",
  },
  {
    code: "abnormal_traffic",
    label: "存在异常刷量或违规推广行为",
    defaultNote: "检测到异常互动或推广行为，已暂时移出推荐池。",
  },
  {
    code: "manual_restore",
    label: "人工复核通过，恢复正常推荐",
    defaultNote: "经人工复核已符合社区与推荐标准，已恢复正常分发。",
  },
  {
    code: "manual_governance",
    label: "其它运营治理调整",
    defaultNote: "",
  },
];

export const GOVERNANCE_PRESETS: Array<{
  id: string;
  label: string;
  desc: string;
  state: ContentState;
  recommendation: RecommendationEligibility;
  riskLevel: RiskLevel;
  reasonCode: string;
}> = [
  {
    id: "restore",
    label: "恢复正常推荐",
    desc: "全站搜索、关注和首页推荐全部恢复",
    state: "active",
    recommendation: "eligible",
    riskLevel: "R0",
    reasonCode: "manual_restore",
  },
  {
    id: "limit_quality",
    label: "质量问题限量",
    desc: "保留详情和主路限量展示，关闭加权与探索位",
    state: "limited",
    recommendation: "limited",
    riskLevel: "R1",
    reasonCode: "quality_metadata",
  },
  {
    id: "block_feed_only",
    label: "仅移出推荐池",
    desc: "详情和搜索仍可看，但不进首页推荐与推广",
    state: "active",
    recommendation: "blocked",
    riskLevel: "R2",
    reasonCode: "inappropriate_content",
  },
  {
    id: "remove",
    label: "彻底下架移出",
    desc: "全端不可见，强制移出推荐且无法推广",
    state: "removed",
    recommendation: "blocked",
    riskLevel: "R4",
    reasonCode: "inappropriate_content",
  },
];

export const CASE_ACTION_OPTIONS: Array<{
  action: string;
  label: string;
  status: "actioned" | "dismissed";
  targetState: string;
  riskLevel: RiskLevel;
  defaultReason: string;
}> = [
  {
    action: "limit_distribution",
    label: "限量分发并提示创作者整改",
    status: "actioned",
    targetState: "limited",
    riskLevel: "R1",
    defaultReason: "经核实存在质量或体验问题，已改为限量分发，整改后可提交申诉。",
  },
  {
    action: "block_recommendation",
    label: "仅移出首页推荐池（保留详情）",
    status: "actioned",
    targetState: "block_only",
    riskLevel: "R2",
    defaultReason: "经核实暂不适合推荐分发，已移出推荐池，原内容详情仍保留。",
  },
  {
    action: "remove_content",
    label: "下架并移出违规内容",
    status: "actioned",
    targetState: "removed",
    riskLevel: "R4",
    defaultReason: "经核实违反社区安全或版权规范，已下架移出。",
  },
  {
    action: "restore_normal",
    label: "申诉通过，恢复正常分发",
    status: "dismissed",
    targetState: "active",
    riskLevel: "R0",
    defaultReason: "复核确认整改已完成，已恢复正常分发资格。",
  },
  {
    action: "dismiss_no_violation",
    label: "核实无违规，驳回案件（不变更状态）",
    status: "dismissed",
    targetState: "keep",
    riskLevel: "R0",
    defaultReason: "经人工核查未发现违规行为，驳回本次举报。",
  },
];

export const MIX_SLOT_OPTIONS: Array<{
  value: MixPolicyConfig["slots"][number];
  label: string;
  hint: string;
}> = [
  { value: "main", label: "个性化主路", hint: "综合兴趣、设备与质量评分最高的内容" },
  { value: "fresh", label: "近30天新品", hint: "近期上架的优质新内容" },
  { value: "community", label: "社区高质", hint: "打开率、安装表现与讨论健康度高的内容" },
  { value: "explore", label: "探索发现", hint: "低疲劳、非头部作者的新鲜发现内容" },
  { value: "editorial", label: "编辑精选", hint: "有运营编辑加权或合规推广的优质内容" },
];

export const MIX_POLICY_PRESETS: Array<{
  id: string;
  label: string;
  title: string;
  slots: MixPolicyConfig["slots"];
  maxPerAuthor: number;
}> = [
  {
    id: "balanced",
    label: "均衡默认",
    title: "首页推荐 · 均衡默认策略",
    slots: ["main", "fresh", "main", "explore"],
    maxPerAuthor: 6,
  },
  {
    id: "fresh_boost",
    label: "新品扶持",
    title: "首页推荐 · 新品冷启动扶持策略",
    slots: ["main", "fresh", "fresh", "explore"],
    maxPerAuthor: 5,
  },
  {
    id: "community_focus",
    label: "社区活跃",
    title: "首页推荐 · 社区高质内容加权策略",
    slots: ["main", "community", "fresh", "explore"],
    maxPerAuthor: 5,
  },
  {
    id: "editorial_mix",
    label: "精选优先",
    title: "首页推荐 · 编辑精选融合策略",
    slots: ["main", "editorial", "fresh", "explore"],
    maxPerAuthor: 6,
  },
];

export function labelOf(dict: Record<string, string>, key: string | null | undefined, fallback = "--") {
  if (!key) return fallback;
  return dict[key] ?? key;
}
