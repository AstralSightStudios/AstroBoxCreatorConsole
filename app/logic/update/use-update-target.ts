import { useQuery } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { detectBetaPlatform, isTauriRuntime, type MacArch } from "./update-checker";

/** 两种 Mac 共用前端产物，WebView UA 也可能都写着 Intel。以原生程序架构为准。 */
export function useUpdateTarget(open: boolean) {
    const platform = detectBetaPlatform();
    const { data, isLoading } = useQuery({
        queryKey: ["runtime-arch"],
        enabled: open && platform === "macos" && isTauriRuntime(),
        queryFn: () => invoke<string>("runtime_arch"),
        staleTime: Infinity,
        retry: false,
        networkMode: "always",
    });
    const arch: MacArch | null = data === "x86_64" || data === "aarch64" ? data : null;
    return { platform, arch, isLoading };
}
