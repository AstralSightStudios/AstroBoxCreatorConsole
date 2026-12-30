import { CubeIcon } from "@phosphor-icons/react";

interface Props {
  title: string;
  tag?: string;
  introduction: string;
  coverUrl: string;
  accentColor?: string;
  textToBlack?: boolean;
  resourceIds: string[];
  pluginNames?: string[];
  square?: boolean;
  coverAspect?: "5 / 4" | "1 / 1";
}

// 对应 AstroBox 的 ExploreFeatured、ExploreCustomSections 和 PrimaryCard。
// 这里没有客户端的本地作品目录，保留关联栏的实际高度，用 ID 标识作品。
export function DiscoverCardPreview({
  title, tag, introduction, coverUrl, accentColor, textToBlack, resourceIds, pluginNames, square, coverAspect,
}: Props) {
  return (
    <div className="relative mx-auto w-full overflow-hidden rounded-[24px] break-words"
      style={{ maxWidth: 296, height: coverAspect ? undefined : square ? undefined : 314,
        aspectRatio: coverAspect ?? (square ? "1" : undefined),
        backgroundColor: accentColor || "#18212f", color: textToBlack ? "#000" : "#fff" }}>
      {/^https?:\/\//i.test(coverUrl.trim()) && (
        <img src={coverUrl.trim()} referrerPolicy="no-referrer" alt={title} className="absolute inset-0 size-full object-cover" />
      )}
      <div className="absolute inset-x-0 bottom-0 h-[65%]" style={{
        background: textToBlack
          ? "linear-gradient(to top, rgba(255,255,255,.96), rgba(255,255,255,.64) 42%, transparent)"
          : "linear-gradient(to top, rgba(0,0,0,.78), rgba(0,0,0,.48) 35%, rgba(0,0,0,.18) 65%, transparent)",
      }} />
      <div className="absolute inset-x-0 bottom-0">
        <div className="p-[18px]">
          <span className="mb-px text-xs opacity-50">{tag}</span>
          <h3 className="m-0 mb-1 text-2xl font-bold leading-tight">{title}</h3>
          <p className="m-0 text-xs opacity-75">{introduction}</p>
        </div>
        {!!pluginNames?.length && <div className="mx-4 mb-3 flex gap-2 overflow-x-auto">
          {pluginNames.map(name => <span key={name} className="flex h-9 max-w-44 shrink-0 items-center rounded-full bg-black/65 px-3 text-xs text-white">
            <span className="truncate">{name}</span>
          </span>)}
        </div>}
        {!!resourceIds.length && <div className="flex h-20 items-center gap-2 overflow-hidden p-4"
          style={{ background: `linear-gradient(to bottom, ${accentColor || "#18212f"}99, #10152099)` }}>
          {resourceIds.map(id => <span key={id} title={id} className="grid size-12 shrink-0 place-items-center rounded-xl bg-white/20">
            <CubeIcon size={22} />
          </span>)}
          {resourceIds.length === 1 && <span className="truncate text-sm font-semibold">{resourceIds[0]}</span>}
        </div>}
      </div>
    </div>
  );
}
