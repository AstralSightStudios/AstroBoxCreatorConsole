import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { sendApiRequest } from "~/api/astrobox/request";

export default function NoteImage({ src }: { src: string }) {
  const target = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(entries => setVisible(entries.some(entry => entry.isIntersecting)));
    if (target.current) observer.observe(target.current);
    return () => observer.disconnect();
  }, []);
  const managed = src.startsWith("ugc:");
  const signed = useQuery({ queryKey: ["note-image", src], enabled: visible && managed,
    staleTime: 15000, gcTime: 20000, retry: 1,
    queryFn: () => sendApiRequest<{ url: string }>("/ugc/image-url", "POST", undefined, { id: src }) });
  const url = managed ? signed.data?.url : src;
  return <div ref={target} className="min-h-24 min-w-24 shrink-0">
    {url && <img src={url} alt="" referrerPolicy="no-referrer" className="max-h-72 max-w-full rounded-lg object-contain" />}
  </div>;
}
