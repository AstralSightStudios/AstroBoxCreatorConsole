import { useCcI18n } from "~/i18n/core";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import {
    WallpaperConfigError,
    normalizeWallpaperConfig,
} from "@claralight-design/wallpaper-engine";
import {
    getInitialWallpaperEditorState,
    loadWallpaperImage,
    parseWallpaperFont,
    renderWallpaperToBlob,
} from "@claralight-design/wallpaper-engine/render";
import type {
    ResolvedWallpaperTemplate,
    WallpaperEditorState,
    WallpaperResources,
    WallpaperTransformState,
} from "@claralight-design/wallpaper-engine";
import { AlertDialog, Button } from "~/components/ScaleAwareThemes";
import { FileCodeIcon, ArrowLeftIcon } from "@phosphor-icons/react";
import { zipSync } from "fflate";
import {
    WALLPAPER_DEVICE_PRESETS,
    createWallpaperConfig,
} from "~/logic/wallpaper/presets";
import {
    addLayer,
    cloneConfig,
    duplicateLayer,
    duplicateTemplateAt,
    flattenAllTemplates,
    getExpandedTemplate,
    getLayer,
    migrateWallpaperConfigForEngine031,
    moveLayerToIndex,
    removeLayer,
    removeTemplate,
    syncLayerAcrossTemplates,
    updateLayer,
    updateTemplate,
    updateWallpaperTransform,
} from "~/logic/wallpaper/json-tree";
import {
    assetFileForRepoPath,
    configPathToRepoPath,
    createWallpaperAssetVariant,
    loadTemplateResources,
    repoPathToConfigPath,
} from "~/logic/wallpaper/load-resources";
import type {
    WallpaperAssetFile,
    WallpaperConfigRaw,
    WallpaperControlValue,
    WallpaperFontAxisConfig,
    WallpaperFontControlConfig,
    WallpaperFontOptionConfig,
    WallpaperLayerConfig,
    WallpaperLayerKind,
    WallpaperTemplateConfig,
} from "~/logic/wallpaper/types";
import {
    createWallpaperBlendControl,
    GLASS_MATERIAL_DEFAULTS,
} from "~/logic/wallpaper/types";
import { controlDefault } from "~/logic/wallpaper/control";
import {
    createWallpaperEditorHistory,
    wallpaperEditorHistoryReducer,
} from "~/logic/wallpaper/editor-history";
import { loadDeviceOptions, type DeviceOption } from "~/logic/devices/catalog";
import { getImageDimensions } from "~/routes/resource/publish/components/uploadUtils";
import { Sidebar } from "./Sidebar";
import { CanvasStage } from "./CanvasStage";
import { Inspector } from "./Inspector";
import { JsonSourcePanel } from "./JsonSourcePanel";
import { WallpaperEditorErrorBoundary } from "./ErrorBoundary";

export interface WallpaperEditorProps {
    title?: string;
    initialConfig?: WallpaperConfigRaw | null;
    initialAssets?: WallpaperAssetFile[];
    /** Directory URL that hosts `wallpaper/wallpaper.json` (edit mode). */
    baseUrl?: string;
    onBack?: () => void;
    onChange?: (payload: { configJson: string; assets: WallpaperAssetFile[] }) => void;
}

type PendingDelete =
    | { kind: "layer"; id: string; name: string }
    | { kind: "template"; index: number; name: string };

function genId(prefix: string): string {
    return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

function mirroredAssetPath(sourcePath: string, layerId: string, flipX: boolean, flipY: boolean): string {
    const normalized = sourcePath.replace(/^\.\//, "");
    const slashIndex = normalized.lastIndexOf("/");
    const directory = slashIndex >= 0 ? normalized.slice(0, slashIndex + 1) : "";
    const fileName = slashIndex >= 0 ? normalized.slice(slashIndex + 1) : normalized;
    const baseName = fileName.replace(/\.[^.]+$/, "") || "asset";
    const safeLayerId = layerId.replace(/[^a-zA-Z0-9_-]+/g, "-");
    const axes = `${flipX ? "x" : ""}${flipY ? "y" : ""}`;
    return `./${directory}${baseName}--${safeLayerId}-mirror-${axes}.png`;
}

function measureTextSize(
    content: string,
    fontSize: number,
    fontWeight: number,
    fontFamily: string,
    letterSpacing: number,
    lineHeight: number,
): { width: number; height: number } {
    try {
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("no 2d context");
        ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
        const lines = content.split("\n");
        let width = 0;
        for (const line of lines) {
            let lineWidth = 0;
            for (const ch of line) {
                lineWidth += ctx.measureText(ch).width + letterSpacing;
            }
            width = Math.max(width, lineWidth);
        }
        return { width: Math.ceil(width), height: Math.ceil(fontSize * lineHeight * lines.length) };
    } catch {
        const width = Math.ceil(content.length * fontSize * 0.6 + letterSpacing * Math.max(0, content.length - 1));
        return { width, height: Math.ceil(fontSize * lineHeight) };
    }
}

function clampAxis(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}

function prepareWallpaperConfigForEditor(config: WallpaperConfigRaw, baseUrl?: string): WallpaperConfigRaw {
    const next = flattenAllTemplates(migrateWallpaperConfigForEngine031(config));
    const base = baseUrl?.replace(/\/+$/, "");
    const toRelative = (src: string) => {
        if (base && src.startsWith(`${base}/`)) return `./${src.slice(base.length + 1)}`;
        return src;
    };
    for (const template of next.templates) {
        for (const layer of template.layers ?? []) {
            if (layer.opacity === undefined) layer.opacity = 1;
            if (layer.type === "asset" && layer.src) layer.src = toRelative(layer.src);
            if (layer.mask) layer.mask = toRelative(layer.mask);
            if (layer.font && typeof layer.font !== "string") {
                for (const option of layer.font.options ?? []) {
                    if (option.src) option.src = toRelative(option.src);
                }
            }
        }
    }
    return next;
}

function parseAndValidate(raw: string, baseUrl?: string) {
    try {
        const parsed = prepareWallpaperConfigForEditor(JSON.parse(raw) as WallpaperConfigRaw, baseUrl);
        normalizeWallpaperConfig(parsed, baseUrl ?? "");
        return { config: parsed, issues: [] as string[] };
    } catch (error) {
        if (error instanceof WallpaperConfigError) {
            return { config: undefined, issues: error.issues };
        }
        return { config: undefined, issues: [(error as Error).message] };
    }
}

export function WallpaperEditor({
    title,
    initialConfig,
    initialAssets,
    baseUrl,
    onBack,
    onChange,
}: WallpaperEditorProps) {
  const { t } = useCcI18n();
    const [configHistory, dispatchConfigHistory] = useReducer(
        wallpaperEditorHistoryReducer,
        initialConfig,
        (source) => createWallpaperEditorHistory(
            source
                ? prepareWallpaperConfigForEditor(source, baseUrl)
                : null,
        ),
    );
    const config = configHistory.present;
    const setConfig = useCallback<Dispatch<SetStateAction<WallpaperConfigRaw | null>>>(
        (update) => {
            dispatchConfigHistory({ type: "set", update, timestamp: Date.now() });
        },
        [],
    );
    const setConfigCheckpoint = useCallback<Dispatch<SetStateAction<WallpaperConfigRaw | null>>>(
        (update) => {
            dispatchConfigHistory({
                type: "set",
                update,
                timestamp: Date.now(),
                checkpoint: true,
            });
        },
        [],
    );
    const undoConfig = useCallback(() => dispatchConfigHistory({ type: "undo" }), []);
    const redoConfig = useCallback(() => dispatchConfigHistory({ type: "redo" }), []);
    const [assetFiles, setAssetFiles] = useState<Record<string, WallpaperAssetFile>>(() => {
        const map: Record<string, WallpaperAssetFile> = {};
        for (const asset of initialAssets ?? []) {
            map[repoPathToConfigPath(asset.path)] = asset;
        }
        return map;
    });
    const [viewMode, setViewMode] = useState<"visual" | "json">("visual");
    const [activeTemplate, setActiveTemplate] = useState(0);
    const [selection, setSelection] = useState<
        | { kind: "layer"; layerId: string }
        | { kind: "canvas" }
        | null
    >(null);
    const [baseImage, setBaseImage] = useState<HTMLImageElement | null>(null);
    const [templateStates, setTemplateStates] = useState<Record<string, WallpaperEditorState>>({});
    const [resources, setResources] = useState<Record<string, WallpaperResources>>({});
    const [renderSimplify, setRenderSimplify] = useState(false);
    const [deviceOptions, setDeviceOptions] = useState<DeviceOption[]>([]);
    const [deviceOptionsLoading, setDeviceOptionsLoading] = useState(true);
    const [deviceOptionsError, setDeviceOptionsError] = useState("");
    const [jsonDraft, setJsonDraft] = useState("");
    const [jsonIssues, setJsonIssues] = useState<string[]>([]);
    const [applyError, setApplyError] = useState("");
    const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);

    const assetInputRef = useRef<HTMLInputElement | null>(null);
    const importInputRef = useRef<HTMLInputElement | null>(null);
    const transformTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const resetTransformOnChangeRef = useRef(false);
    const pendingAssetLayerRef = useRef<null | { kind: "asset" }>(null);
    const lastValidResolvedRef = useRef<ResolvedWallpaperTemplate[]>([]);
    const lastValidConfigRef = useRef<WallpaperConfigRaw | null>(
        config ? cloneConfig(config) : null,
    );

    useEffect(() => {
        document.documentElement.classList.add("wallpaper-editor-active");
        return () => {
            document.documentElement.classList.remove("wallpaper-editor-active");
        };
    }, []);

    useEffect(() => {
        let cancelled = false;
        setDeviceOptionsLoading(true);
        setDeviceOptionsError("");
        loadDeviceOptions()
            .then((options) => {
                if (!cancelled) setDeviceOptions(options);
            })
            .catch(() => {
                if (!cancelled) {
                    setDeviceOptions([]);
                    setDeviceOptionsError(t("设备库加载失败"));
                }
            })
            .finally(() => {
                if (!cancelled) setDeviceOptionsLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    const { resolved, configIssues } = useMemo(() => {
        if (!config) {
            lastValidResolvedRef.current = [];
            return { resolved: [] as ResolvedWallpaperTemplate[], configIssues: [] as string[] };
        }
        try {
            const next = normalizeWallpaperConfig(config, baseUrl ?? "");
            lastValidResolvedRef.current = next;
            lastValidConfigRef.current = cloneConfig(config);
            return { resolved: next, configIssues: [] as string[] };
        } catch (error) {
            const issues =
                error instanceof WallpaperConfigError
                    ? error.issues
                    : [(error as Error).message];
            return { resolved: lastValidResolvedRef.current, configIssues: issues };
        }
    }, [config, baseUrl]);

    const resolvedForView = resolved.length > 0 ? resolved : null;

    const templateCount = config?.templates?.length ?? 0;
    const activeIndex = Math.min(activeTemplate, Math.max(0, templateCount - 1));
    const expandedActiveTemplate = config ? getExpandedTemplate(config, activeIndex) : null;
    const layers = Array.isArray(expandedActiveTemplate?.layers)
        ? (expandedActiveTemplate!.layers ?? [])
        : [];
    const selectedLayerId = selection?.kind === "layer" ? selection.layerId : null;
    const selectedLayer = selectedLayerId
        ? layers.find((layer) => layer.id === selectedLayerId) ?? null
        : null;
    const inspectorMode: "layer" | "canvas" = selectedLayer ? "layer" : "canvas";
    const transformControls = expandedActiveTemplate?.wallpaperTransform ?? {};

    // Emit serialized payload whenever config / assets change.
    useEffect(() => {
        if (!config) {
            onChange?.({ configJson: "", assets: [] });
            return;
        }
        onChange?.({
            configJson: JSON.stringify(config, null, 2),
            assets: Object.values(assetFiles),
        });
    }, [config, assetFiles, onChange]);

    // Keep editor states in sync with resolved templates (preserve live transform).
    useEffect(() => {
        if (!config) return;
        // 通过侧边栏整体缩放/旋转编辑默认值时，需要把实时变换重置到新默认值，实时刷新预览。
        const shouldReset = resetTransformOnChangeRef.current;
        resetTransformOnChangeRef.current = false;
        setTemplateStates((prev) => {
            const next: Record<string, WallpaperEditorState> = {};
            for (const template of resolved) {
                try {
                    const fresh = getInitialWallpaperEditorState(template, baseImage ?? undefined);
                    if (prev[template.id] && !shouldReset) {
                        fresh.transform = prev[template.id].transform;
                    }
                    next[template.id] = fresh;
                } catch (error) {
                    console.warn("[wallpaper] 编辑状态初始化失败", template.id, error);
                }
            }
            return next;
        });
    }, [resolved, baseImage, config]);

    // 素材只与图层 src/mask/font 地址相关；数值/控件改动不触发重新加载素材（滑块拖动更流畅）。
    const resourceKey = useMemo(() => {
        return resolved
            .map((template) =>
                [
                    template.id,
                    ...template.layers.flatMap((layer) => [
                        layer.type === "asset" ? layer.assetUrl ?? "" : "",
                        layer.maskUrl ?? "",
                        ...(layer.text?.font.options
                            .map((option) => option.fontUrl ?? "")
                            .filter(Boolean) ?? []),
                    ]),
                ].join("|"),
            )
            .join(";");
    }, [resolved]);

    const resourceTemplates = useMemo(() => resolved, [resourceKey]);

    // Load per-template resources (assets / masks / fonts) through the engine loaders.
    useEffect(() => {
        if (resourceTemplates.length === 0) return;
        let cancelled = false;
        const load = async () => {
            const map: Record<string, WallpaperResources> = {};
            for (const template of resourceTemplates) {
                try {
                    const result = await loadTemplateResources(template, {
                        resolvePath: (path) => assetFiles[path]?.url,
                    });
                    if (cancelled) return;
                    map[template.id] = result;
                } catch (error) {
                    console.warn("[wallpaper] 素材加载失败", template.id, error);
                    map[template.id] = { assets: {}, masks: {} };
                }
            }
            setResources(map);
        };
        load();
        return () => {
            cancelled = true;
        };
    }, [resourceTemplates, assetFiles]);

    // JSON view draft sync.
    const openJsonView = useCallback(() => {
        setJsonDraft(config ? JSON.stringify(config, null, 2) : "{}");
        setJsonIssues(configIssues);
        setViewMode("json");
    }, [config, configIssues]);

    const emitFromConfig = useCallback((next: WallpaperConfigRaw) => {
        setConfig(next);
        return next;
    }, []);

    const handleUploadTestImage = useCallback(async (file: File) => {
        const url = URL.createObjectURL(file);
        try {
            const image = await loadWallpaperImage(url);
            setBaseImage(image);
        } catch (error) {
            console.error("测试壁纸加载失败", error);
            setApplyError(t("测试壁纸加载失败，请更换图片。"));
        }
    }, []);

    const handleExport = useCallback(async () => {
        if (!resolvedForView || !config) return;
        try {
            const files: Record<string, Uint8Array> = {};
            for (const [index, template] of resolvedForView.entries()) {
                const state = templateStates[template.id];
                const res = resources[template.id];
                if (!state || !res) continue;
                const blob = await renderWallpaperToBlob(
                    template,
                    state,
                    baseImage ?? undefined,
                    res,
                );
                const safeName = (template.watchface?.name || template.deviceKey || template.id)
                    .replace(/[\\/:*?"<>|]/g, "-")
                    .trim() || template.id;
                files[`${String(index + 1).padStart(2, "0")}-${safeName}.png`] =
                    new Uint8Array(await blob.arrayBuffer());
            }
            if (Object.keys(files).length === 0) return;
            const archive = new Blob([Uint8Array.from(zipSync(files))], {
                type: "application/zip",
            });
            const url = URL.createObjectURL(archive);
            const link = document.createElement("a");
            link.href = url;
            link.download = t("{1}-全部设备.zip", [title?.trim() || "wallpaper"]);
            link.click();
            URL.revokeObjectURL(url);
        } catch (error) {
            setApplyError((error as Error).message);
        }
    }, [baseImage, config, resolvedForView, resources, templateStates, title]);

    const handleTransformChange = useCallback(
        (templateId: string, transform: WallpaperTransformState) => {
            setTemplateStates((prev) => {
                const current = prev[templateId];
                if (!current) return prev;
                return { ...prev, [templateId]: { ...current, transform } };
            });
            if (transformTimerRef.current) clearTimeout(transformTimerRef.current);
            transformTimerRef.current = setTimeout(() => {
                setConfig((prev) => {
                    if (!prev) return prev;
                    const index = prev.templates.findIndex((template) => template.id === templateId);
                    if (index < 0) return prev;
                    const transform = prev.templates[index].wallpaperTransform;
                    const round = (value: number) => Math.round(value * 100) / 100;
                    const patch: Record<string, unknown> = {};
                    if (transform?.scale && typeof transform.scale === "object") {
                        patch.scale = { ...transform.scale, default: round(transform.scale.default ?? 1) };
                    }
                    if (transform?.rotation && typeof transform.rotation === "object") {
                        patch.rotation = { ...transform.rotation, default: round(transform.rotation.default ?? 0) };
                    }
                    if (Object.keys(patch).length === 0) return prev;
                    // 整体缩放/旋转默认值对所有设备一致
                    let next = prev;
                    for (let i = 0; i < next.templates.length; i++) {
                        next = updateWallpaperTransform(next, i, patch);
                    }
                    return next;
                });
            }, 800);
        },
        [],
    );

    // 多设备同步的图层属性：常见样式 + 文字样式 + 位置/旋转（含文字框）。
    const SYNC_LAYER_KEYS = new Set([
        "opacity",
        "blur",
        "backdropBlur",
        "blendMode",
        "color",
        "content",
        "maxLength",
        "font",
        "fontSize",
        "fontWeight",
        "letterSpacing",
        "lineHeight",
        "textAlign",
        "verticalAlign",
        "transform",
        "textBox",
        "visible",
        "geometry",
        "material",
    ]);

    const patchLayerById = useCallback(
        (layerId: string, patch: Partial<WallpaperLayerConfig>) => {
            if (!config || !layerId) return;
            const currentLayer = getLayer(config, activeIndex, layerId);
            const effectivePatch = patch.transform
                ? {
                      ...patch,
                      transform: { ...(currentLayer?.transform ?? {}), ...patch.transform },
                  }
                : patch;
            const patchKeys = Object.keys(effectivePatch);
            const isSyncFlagPatch =
                patchKeys.length === 1 && patchKeys[0] === "syncAcrossDevices";

            // 多设备同步按图层独立配置。同步开关/样式改动应用到所有设备；
            // 某设备缺少该图层时自动复制创建（仅在开启同步时）。
            if (isSyncFlagPatch) {
                const enabling = effectivePatch.syncAcrossDevices === true;
                const sourceLayer = currentLayer;
                setConfig((prev) => {
                    if (!prev) return prev;
                    return syncLayerAcrossTemplates(
                        prev,
                        layerId,
                        sourceLayer,
                        effectivePatch,
                        enabling,
                    );
                });
                return;
            }

            const isSyncPatch =
                patchKeys.length > 0 &&
                patchKeys.every((key) => SYNC_LAYER_KEYS.has(key));
            const layerSync =
                currentLayer?.syncAcrossDevices === true;
            if (layerSync && isSyncPatch) {
                const sourceLayer = currentLayer;
                setConfig((prev) => {
                    if (!prev) return prev;
                    return syncLayerAcrossTemplates(
                        prev,
                        layerId,
                        sourceLayer,
                        effectivePatch,
                        true,
                    );
                });
                return;
            }
            setConfig((prev) => (prev ? updateLayer(prev, activeIndex, layerId, effectivePatch) : prev));
        },
        [activeIndex, config],
    );

    const handleLayerPatch = useCallback(
        (patch: Partial<WallpaperLayerConfig>) => {
            if (!selectedLayerId) return;
            patchLayerById(selectedLayerId, patch);
        },
        [patchLayerById, selectedLayerId],
    );

    const handleAddLayer = useCallback(
        (kind: WallpaperLayerKind) => {
            if (!config) return;
            if (kind === "asset") {
                pendingAssetLayerRef.current = { kind: "asset" };
                assetInputRef.current?.click();
                return;
            }
            const layer: WallpaperLayerConfig =
                kind === "text"
                    ? (() => {
                          const template = getExpandedTemplate(config, activeIndex);
                          const canvasW = template.canvas?.width ?? 0;
                          const canvasH = template.canvas?.height ?? 0;
                          const content = "AstroBox";
                          const fontSize = 32;
                          const { width: boxW, height: boxH } = measureTextSize(
                              content,
                              fontSize,
                              400,
                              "sans-serif",
                              0,
                              1.2,
                          );
                          const textBox = {
                              x: Math.max(0, Math.round((canvasW - boxW) / 2)),
                              y: Math.max(0, Math.round((canvasH - boxH) / 2)),
                              width: Math.max(1, Math.round(boxW)),
                              height: Math.max(1, Math.round(boxH)),
                          };
                          return {
                              id: genId("text"),
                              name: t("文字"),
                              type: "text",
                              clip: "frame",
                              opacity: { default: 1, min: 0, max: 1, step: 0.01, adjustable: true },
                              blendMode: createWallpaperBlendControl(),
                              content: { default: content, adjustable: true },
                              maxLength: 20,
                              textBox,
                              font: {
                                  default: "sans-serif",
                                  adjustable: true,
                                  options: [{ id: "sans-serif", name: t("默认字体"), family: "sans-serif" }],
                              },
                              fontSize: { default: fontSize, min: 8, max: 120, step: 1, adjustable: true },
                              fontWeight: { default: 400, min: 400, max: 400, step: 1, adjustable: false },
                              color: { default: "#ffffff", adjustable: true, allowCustom: true },
                              textAlign: { default: "center", adjustable: true, options: ["left", "center", "right"] },
                              verticalAlign: { default: "middle", adjustable: true, options: ["top", "middle", "bottom"] },
                              letterSpacing: { default: 0, min: -4, max: 20, step: 1, adjustable: true },
                              lineHeight: { default: 1.2, min: 0.5, max: 3, step: 0.05, adjustable: true },
                          };
                      })()
                    : kind === "wallpaper"
                      ? {
                            id: genId("photo"),
                            name: t("壁纸层"),
                            type: "wallpaper",
                            clip: "frame",
                            blur: { default: 0, min: 0, max: 30, step: 1, adjustable: true },
                            blendMode: createWallpaperBlendControl(),
                        }
                      : kind === "glass"
                        ? (() => {
                              const template = getExpandedTemplate(config, activeIndex);
                              const canvasW = template.canvas?.width ?? 0;
                              const canvasH = template.canvas?.height ?? 0;
                              return {
                                  id: genId("glass"),
                                  name: t("玻璃"),
                                  type: "glass",
                                  clip: "frame",
                                  opacity: { default: 1, min: 0, max: 1, step: 0.01, adjustable: true },
                                  blendMode: createWallpaperBlendControl(),
                                  visible: true,
                                  transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
                                  geometry: {
                                      type: "rounded-rect",
                                      width: Math.max(1, Math.round(canvasW / 2)),
                                      height: Math.max(1, Math.round(canvasH / 2)),
                                      radius: Math.max(1, Math.round(Math.min(canvasW, canvasH) / 8)),
                                  },
                                  material: { ...GLASS_MATERIAL_DEFAULTS },
                              };
                          })()
                        : {
                            id: genId("tint"),
                            name: t("明暗层"),
                            type: "tint",
                            clip: "frame",
                            amount: { default: 0, min: -1, max: 1, step: 0.01, adjustable: true },
                            lightColor: "#ffffff",
                            darkColor: "#000000",
                            blendMode: createWallpaperBlendControl(),
                        };
            const next = addLayer(config, activeIndex, layer);
            setConfig(next);
            setSelection({ kind: "layer", layerId: layer.id });
        },
        [activeIndex, config],
    );

    const handleSelectCanvas = useCallback(() => {
        setSelection({ kind: "canvas" });
    }, []);

    const handleSelectLayer = useCallback((layerId: string) => {
        setSelection({ kind: "layer", layerId });
    }, []);

    const handleAssetFlip = useCallback(
        async (axis: "x" | "y") => {
            if (!config || !selectedLayerId) return;
            const layer = getLayer(config, activeIndex, selectedLayerId);
            if (!layer || layer.type !== "asset" || !layer.src) return;

            const nextFlipX = axis === "x" ? layer.transform?.flipX !== true : layer.transform?.flipX === true;
            const nextFlipY = axis === "y" ? layer.transform?.flipY !== true : layer.transform?.flipY === true;
            const sourcePath = layer.transform?.mirrorSource ?? layer.src;

            if (!nextFlipX && !nextFlipY) {
                setConfig((prev) => {
                    if (!prev) return prev;
                    const current = getLayer(prev, activeIndex, selectedLayerId);
                    if (!current) return prev;
                    const transform = { ...(current.transform ?? {}) };
                    delete transform.flipX;
                    delete transform.flipY;
                    delete transform.mirrorSource;
                    return updateLayer(prev, activeIndex, selectedLayerId, {
                        src: sourcePath,
                        transform,
                    });
                });
                setApplyError("");
                return;
            }

            const sourceAsset = assetFiles[sourcePath];
            if (!sourceAsset) {
                setApplyError(t("找不到原始图片素材，无法生成镜像。"));
                return;
            }

            const variantPath = mirroredAssetPath(sourcePath, selectedLayerId, nextFlipX, nextFlipY);
            let variantAsset = assetFiles[variantPath];
            if (!variantAsset) {
                try {
                    variantAsset = await createWallpaperAssetVariant(
                        sourceAsset,
                        configPathToRepoPath(variantPath),
                        nextFlipX,
                        nextFlipY,
                    );
                } catch (error) {
                    setApplyError(`镜像素材生成失败：${(error as Error).message ?? t("未知错误")}`);
                    return;
                }
                setAssetFiles((prev) => ({ ...prev, [variantPath]: variantAsset! }));
            }

            setConfig((prev) => {
                if (!prev) return prev;
                const current = getLayer(prev, activeIndex, selectedLayerId);
                if (!current) return prev;
                return updateLayer(prev, activeIndex, selectedLayerId, {
                    src: variantPath,
                    transform: {
                        ...(current.transform ?? {}),
                        flipX: nextFlipX,
                        flipY: nextFlipY,
                        mirrorSource: sourcePath,
                    },
                });
            });
            setApplyError("");
        },
        [activeIndex, assetFiles, config, selectedLayerId],
    );

    const handleAssetChosen = useCallback(
        async (file: File) => {
            if (!config || !pendingAssetLayerRef.current) return;
            pendingAssetLayerRef.current = null;
            const dims = await getImageDimensions(file).catch(() => ({ width: 256, height: 256 }));
            const configPath = `./assets/${file.name}`;
            const url = URL.createObjectURL(file);
            setAssetFiles((prev) => ({
                ...prev,
                [configPath]: assetFileForRepoPath(configPathToRepoPath(configPath), url, file),
            }));
            const layer: WallpaperLayerConfig = {
                id: genId("asset"),
                name: file.name.replace(/\.[^.]+$/, ""),
                type: "asset",
                src: configPath,
                clip: "frame",
                rect: { x: 0, y: 0, width: dims.width, height: dims.height },
                transform: { x: 0, y: 0, scale: 1, rotation: 0 },
                opacity: { default: 1, min: 0, max: 1, step: 0.01, adjustable: true },
                blur: { default: 0, min: 0, max: 30, step: 1, adjustable: true },
                backdropBlur: { default: 0, min: 0, max: 30, step: 1, adjustable: true },
                blendMode: createWallpaperBlendControl(),
            };
            setConfig((prev) => (prev ? addLayer(prev, activeIndex, layer) : prev));
            setSelection({ kind: "layer", layerId: layer.id });
        },
        [activeIndex, config],
    );

    const handleMaskUpload = useCallback(
        async (file: File) => {
            if (!config || !selectedLayerId) return;
            try {
                const configPath = `./assets/${file.name}`;
                const url = URL.createObjectURL(file);
                setAssetFiles((prev) => ({
                    ...prev,
                    [configPath]: assetFileForRepoPath(configPathToRepoPath(configPath), url, file),
                }));
                const updated = updateLayer(config, activeIndex, selectedLayerId, { mask: configPath });
                setConfig(updated);
                setApplyError("");
            } catch (error) {
                console.error("[wallpaper] 蒙版导入失败", error);
                setApplyError(`蒙版导入失败：${(error as Error).message ?? t("未知错误")}`);
            }
        },
        [activeIndex, config, selectedLayerId],
    );

    const handleAssetReplace = useCallback(
        async (file: File) => {
            if (!config || !selectedLayerId) return;
            const configPath = `./assets/${file.name}`;
            const url = URL.createObjectURL(file);
            setAssetFiles((prev) => ({
                ...prev,
                [configPath]: assetFileForRepoPath(configPathToRepoPath(configPath), url, file),
            }));
            setConfig((prev) => (prev ? updateLayer(prev, activeIndex, selectedLayerId, { src: configPath }) : prev));
        },
        [activeIndex, config, selectedLayerId],
    );

    const handleFontUpload = useCallback(
        async (file: File) => {
            if (!config || !selectedLayerId) return;
            const configPath = `./assets/${file.name}`;
            const url = URL.createObjectURL(file);
            setAssetFiles((prev) => ({
                ...prev,
                [configPath]: assetFileForRepoPath(configPathToRepoPath(configPath), url, file),
            }));
            let axes: WallpaperFontAxisConfig[] = [];
            try {
                const parsed = parseWallpaperFont(await file.arrayBuffer());
                axes = (parsed.parsedFont?.axes ?? []).map((axis) => ({
                    tag: axis.tag,
                    name: axis.name,
                    min: axis.min,
                    default: axis.default,
                    max: axis.max,
                }));
            } catch (error) {
                console.warn("[wallpaper] 字体轴解析失败", file.name, error);
            }
            const wghtAxis = axes.find((axis) => axis.tag === "wght");
            const fontWeight: WallpaperControlValue = wghtAxis
                ? {
                      default: clampAxis(wghtAxis.default, wghtAxis.min, wghtAxis.max),
                      min: wghtAxis.min,
                      max: wghtAxis.max,
                      step: 1,
                      adjustable: true,
                  }
                : { default: 400, min: 400, max: 400, step: 1, adjustable: false };
            const option: WallpaperFontOptionConfig = {
                id: `font-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
                name: file.name,
                family: file.name.replace(/\.[^.]+$/, ""),
                src: configPath,
                axes,
            };
            setConfig((prev) => {
                if (!prev) return prev;
                const sourceLayer = getLayer(prev, activeIndex, selectedLayerId);
                const current = sourceLayer?.font;
                const fontControl: WallpaperFontControlConfig =
                    current && typeof current !== "string"
                        ? current
                        : {
                              default: "sans-serif",
                              adjustable: true,
                              options: [{ id: "sans-serif", name: t("默认字体"), family: "sans-serif" }],
                          };
                const options = [...(fontControl.options ?? []).filter((entry) => entry.id !== option.id), option];
                const patch = {
                    font: { ...fontControl, default: option.id, options },
                    fontWeight,
                } as Partial<WallpaperLayerConfig>;
                return sourceLayer?.syncAcrossDevices === true
                    ? syncLayerAcrossTemplates(prev, selectedLayerId, sourceLayer, patch, true)
                    : updateLayer(prev, activeIndex, selectedLayerId, patch);
            });
        },
        [activeIndex, config, selectedLayerId],
    );

    // 文字框自适应内容：按当前内容/字号/字重/字体重新测量并把文字框居中。
    const handleFitTextBox = useCallback(() => {
        if (!config || !selectedLayerId) return;
        const layer = getLayer(config, activeIndex, selectedLayerId);
        if (!layer || layer.type !== "text") return;
        const template = getExpandedTemplate(config, activeIndex);
        const canvasW = template.canvas?.width ?? 0;
        const canvasH = template.canvas?.height ?? 0;
        const content = typeof layer.content === "string" ? layer.content : (layer.content?.default ?? "");
        const fontSize = controlDefault(layer.fontSize, 32);
        const fontWeight = controlDefault(layer.fontWeight, 400);
        const letterSpacing = controlDefault(layer.letterSpacing, 0);
        const lineHeight = controlDefault(layer.lineHeight, 1.2);
        const fontControl = typeof layer.font === "string" ? undefined : layer.font;
        const fontFamily =
            typeof layer.font === "string"
                ? layer.font
                : (fontControl?.options?.find((option) => option.id === fontControl?.default)?.family ??
                  "sans-serif");
        const { width, height } = measureTextSize(content, fontSize, fontWeight, fontFamily, letterSpacing, lineHeight);
        const textBox = {
            x: Math.max(0, Math.round((canvasW - width) / 2)),
            y: Math.max(0, Math.round((canvasH - height) / 2)),
            width: Math.max(1, Math.round(width)),
            height: Math.max(1, Math.round(height)),
        };
        setConfig((prev) => (prev ? updateLayer(prev, activeIndex, selectedLayerId, { textBox }) : prev));
    }, [activeIndex, config, selectedLayerId]);

    const handleRemoveLayer = useCallback(
        (id: string) => {
            if (!config) return;
            const layer = getLayer(config, activeIndex, id);
            if (!layer) return;
            setPendingDelete({ kind: "layer", id, name: layer.name || layer.id });
        },
        [activeIndex, config],
    );

    const handleDuplicateLayer = useCallback(
        (id: string) => {
            if (!config || !getLayer(config, activeIndex, id)) return;
            const newLayerId = `${id}-copy-${Date.now().toString(36)}`;
            setConfig((prev) =>
                prev ? duplicateLayer(prev, activeIndex, id, newLayerId) : prev,
            );
            setSelection({ kind: "layer", layerId: newLayerId });
        },
        [activeIndex, config],
    );

    // 编辑器未聚焦文本控件时，删除键操作当前图层，避免 WebView 将 Backspace 当作返回。
    useEffect(() => {
        const handleEditorKeyDown = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            const isEditable =
                target?.isContentEditable === true ||
                target?.tagName === "INPUT" ||
                target?.tagName === "TEXTAREA" ||
                target?.tagName === "SELECT";
            if (viewMode !== "visual" || isEditable) return;

            const key = event.key.toLowerCase();
            if ((event.metaKey || event.ctrlKey) && key === "z") {
                event.preventDefault();
                event.stopPropagation();
                if (event.shiftKey) redoConfig();
                else undoConfig();
                return;
            }
            if ((event.metaKey || event.ctrlKey) && key === "y") {
                event.preventDefault();
                event.stopPropagation();
                redoConfig();
                return;
            }
            if (!selectedLayerId || pendingDelete) return;
            if (key === "backspace" || key === "delete") {
                event.preventDefault();
                event.stopPropagation();
                handleRemoveLayer(selectedLayerId);
                return;
            }
            if ((event.metaKey || event.ctrlKey) && key === "d") {
                event.preventDefault();
                event.stopPropagation();
                handleDuplicateLayer(selectedLayerId);
            }
        };

        window.addEventListener("keydown", handleEditorKeyDown);
        return () => window.removeEventListener("keydown", handleEditorKeyDown);
    }, [
        handleDuplicateLayer,
        handleRemoveLayer,
        pendingDelete,
        redoConfig,
        selectedLayerId,
        undoConfig,
        viewMode,
    ]);

    const handleMoveLayerTo = useCallback(
        (layerId: string, toIndex: number) => {
            if (!config) return;
            setConfig((prev) => (prev ? moveLayerToIndex(prev, activeIndex, layerId, toIndex) : prev));
        },
        [activeIndex, config],
    );

    const handleCanvasPatch = useCallback(
        (patch: Partial<WallpaperTemplateConfig>) => {
            if (!config) return;
            setConfig((prev) => (prev ? updateTemplate(prev, activeIndex, patch) : prev));
        },
        [activeIndex, config],
    );

    const handleDuplicateTemplate = useCallback(
        (index: number) => {
            if (!config) return;
            setConfig((prev) => (prev ? duplicateTemplateAt(prev, index) : prev));
        },
        [config],
    );

    const handleAddCanvas = useCallback(() => {
        if (!config || config.templates.length === 0) return;
        const newIndex = activeIndex + 1;
        setConfig((prev) => (prev ? duplicateTemplateAt(prev, activeIndex) : prev));
        setActiveTemplate(newIndex);
        setSelection({ kind: "canvas" });
    }, [activeIndex, config]);

    const handleRemoveTemplate = useCallback(
        (index: number) => {
            if (!config || config.templates.length <= 1) return;
            const template = config.templates[index];
            setPendingDelete({
                kind: "template",
                index,
                name: template.watchface?.name || template.deviceKey || template.id,
            });
        },
        [config],
    );

    const handleConfirmDelete = useCallback(() => {
        if (!pendingDelete) return;
        if (pendingDelete.kind === "layer") {
            setConfigCheckpoint((prev) =>
                prev ? removeLayer(prev, activeIndex, pendingDelete.id) : prev,
            );
            if (selectedLayerId === pendingDelete.id) {
                setSelection({ kind: "canvas" });
            }
        } else {
            const removedIndex = pendingDelete.index;
            setConfigCheckpoint((prev) =>
                prev && prev.templates.length > 1
                    ? removeTemplate(prev, removedIndex)
                    : prev,
            );
            setActiveTemplate((current) =>
                current > removedIndex
                    ? current - 1
                    : current === removedIndex
                      ? Math.max(0, current - 1)
                      : current,
            );
            setSelection({ kind: "canvas" });
        }
        setPendingDelete(null);
    }, [
        activeIndex,
        pendingDelete,
        selectedLayerId,
        setConfigCheckpoint,
    ]);

    const handleTransformPatch = useCallback(
        (patch: Record<string, unknown>) => {
            if (!config) return;
            // 仅当默认值改变时重置实时预览；改区间/步长/可调不影响当前视图。
            const patchScale = patch.scale;
            const patchRotation = patch.rotation;
            const current = getExpandedTemplate(config, activeIndex)?.wallpaperTransform ?? {};
            const scaleDefaultChanged =
                controlDefault(patchScale as WallpaperControlValue, 1) !==
                controlDefault(current.scale, 1);
            const rotationDefaultChanged =
                controlDefault(patchRotation as WallpaperControlValue, 0) !==
                controlDefault(current.rotation, 0);
            if (scaleDefaultChanged || rotationDefaultChanged) {
                resetTransformOnChangeRef.current = true;
            }
            // 整体缩放/旋转为全局设置：应用到所有设备。
            setConfig((prev) => {
                if (!prev) return prev;
                let next = prev;
                for (let index = 0; index < next.templates.length; index++) {
                    next = updateWallpaperTransform(next, index, patch);
                }
                return next;
            });
        },
        [activeIndex, config],
    );

    const handleCreateFromPreset = useCallback((presetId: string) => {
        const preset = WALLPAPER_DEVICE_PRESETS.find((item) => item.id === presetId);
        if (!preset) return;
        const created = createWallpaperConfig(preset);
        setConfig(created);
        setActiveTemplate(0);
        setSelection({ kind: "canvas" });
        setBaseImage(null);
    }, []);

    const handleImportJson = useCallback(async (file: File) => {
        const text = await file.text();
        const { config: parsed, issues } = parseAndValidate(text, baseUrl);
        if (!parsed) {
            setApplyError(`导入失败：${issues[0] ?? t("JSON 无效")}`);
            return;
        }
        setConfig(parsed);
        setActiveTemplate(0);
        setSelection({ kind: "canvas" });
        setApplyError("");
    }, [baseUrl]);

    const handleApplyJson = useCallback(() => {
        const { config: parsed, issues } = parseAndValidate(jsonDraft, baseUrl);
        setJsonIssues(issues);
        if (parsed) {
            setConfig(parsed);
            setApplyError("");
            setViewMode("visual");
        }
    }, [baseUrl, jsonDraft]);

    const handleDiscardJson = useCallback(() => {
        if (configIssues.length > 0 && lastValidConfigRef.current) {
            setConfig(cloneConfig(lastValidConfigRef.current));
        }
        setJsonDraft("");
        setJsonIssues([]);
        setViewMode("visual");
    }, [configIssues.length]);

    // Reset active template bounds when templates change.
    useEffect(() => {
        if (config && activeTemplate >= config.templates.length) {
            setActiveTemplate(Math.max(0, config.templates.length - 1));
        }
    }, [activeTemplate, config]);

    useEffect(() => {
        if (selection?.kind === "layer" && !selectedLayer) {
            setSelection({ kind: "canvas" });
        }
    }, [selectedLayer, selection?.kind]);

    // Preset picker / empty state
    if (!config) {
        return (
            <div
                className="wallpaper-editor-root flex h-full w-full flex-col items-center justify-center gap-6 p-8"
                style={{ background: "var(--color-editor-canvas)" }}
            >
                <div className="wallpaper-editor-narrow-screen-notice" role="status">
                    {t("请切换至宽屏幕使用壁纸编辑器")}</div>
                {onBack && (
                    <button
                        type="button"
                        onClick={onBack}
                        className="wallpaper-editor-empty-back absolute left-3 top-3 flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm text-white/60 transition hover:bg-white/10 hover:text-white"
                    >
                        <ArrowLeftIcon size={16} weight="regular" />
                        {t("返回")}</button>
                )}
                <div className="flex max-w-2xl flex-col gap-3">
                    <p className="text-center text-base font-medium text-white">{t("从设备模板开始，或导入已有配置")}</p>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {WALLPAPER_DEVICE_PRESETS.map((preset) => (
                            <button
                                key={preset.id}
                                type="button"
                                onClick={() => handleCreateFromPreset(preset.id)}
                                className="flex flex-col items-center gap-1 rounded-lg border border-white/10 bg-[var(--color-editor-control)] px-4 py-3 text-sm text-white/85 transition hover:border-[var(--color-editor-blue-fg)]"
                            >
                                <span>{preset.title}</span>
                                <span className="text-xs text-white/45">
                                    {preset.width} × {preset.height}
                                </span>
                            </button>
                        ))}
                    </div>
                    <button
                        type="button"
                        onClick={() => importInputRef.current?.click()}
                        className="mt-2 flex items-center justify-center gap-2 rounded-lg border border-white/10 bg-transparent px-4 py-2.5 text-sm text-white/70 transition hover:border-white/30"
                    >
                        <FileCodeIcon size={16} weight="regular" />
                        {t("导入壁纸配置 JSON")}</button>
                    <input
                        ref={importInputRef}
                        type="file"
                        accept="application/json,.json"
                        className="hidden"
                        onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) void handleImportJson(file);
                            e.target.value = "";
                        }}
                    />
                    {applyError && <p className="text-center text-xs text-red-400">{applyError}</p>}
                </div>
            </div>
        );
    }

    return (
        <div
            className="wallpaper-editor-root flex h-full w-full flex-col"
            style={{ background: "var(--color-editor-bg)" }}
        >
            <div className="wallpaper-editor-narrow-screen-notice" role="status">
                {t("请切换至宽屏幕使用壁纸编辑器")}</div>
            {configIssues.length > 0 && viewMode === "visual" && (
                <div className="shrink-0 border-t border-amber-400/30 bg-amber-400/10 px-3 py-2">
                    <div className="flex items-center justify-between gap-3">
                        <p className="text-xs font-medium text-amber-200">
                            {t("配置有")} {configIssues.length} {t("处不合法，已暂停实时渲染。")}</p>
                        <button
                            type="button"
                            onClick={openJsonView}
                            className="shrink-0 rounded-md border border-amber-400/40 px-2 py-0.5 text-xs text-amber-200 transition hover:bg-amber-400/10"
                        >
                            {t("前往 JSON 修复")}</button>
                    </div>
                    <ul className="mt-1 list-disc pl-5 text-[11px] leading-4 text-amber-100/70">
                        {configIssues.slice(0, 4).map((issue, index) => (
                            <li key={index}>{issue}</li>
                        ))}
                        {configIssues.length > 4 && <li>{t("… 其余")} {configIssues.length - 4} {t("条")}</li>}
                    </ul>
                </div>
            )}
            {applyError && (
                <div className="shrink-0 border-t border-red-400/30 bg-red-400/10 px-3 py-1.5 text-xs text-red-300">
                    {applyError}
                </div>
            )}

            <div className="relative flex min-h-0 flex-1 flex-row">
                {viewMode === "visual" ? (
                    <WallpaperEditorErrorBoundary
                        onReset={openJsonView}
                    >
                        <Sidebar
                            title={title ?? ""}
                            onBack={() => onBack?.()}
                            onOpenJson={openJsonView}
                            canUndo={configHistory.past.length > 0}
                            canRedo={configHistory.future.length > 0}
                            onUndo={undoConfig}
                            onRedo={redoConfig}
                            onSelectCanvas={handleSelectCanvas}
                            hasConfig
                            onUploadTestImage={(file) => void handleUploadTestImage(file)}
                            onExport={() => void handleExport()}
                            layers={layers}
                            selectedLayerId={selectedLayerId}
                            onSelectLayer={handleSelectLayer}
                            onAddLayer={handleAddLayer}
                            onAddCanvas={handleAddCanvas}
                            onRemoveLayer={handleRemoveLayer}
                            onDuplicateLayer={handleDuplicateLayer}
                            onMoveLayerTo={handleMoveLayerTo}
                        />
                        <div style={{ width: "var(--editor-divider-width)", background: "var(--color-editor-divider)" }} />
                        <main
                            className="min-w-0 flex-1"
                            style={{ background: "var(--color-editor-canvas)" }}
                        >
                            <CanvasStage
                                resolved={resolved}
                                templateStates={templateStates}
                                resources={resources}
                                baseImage={baseImage}
                                deviceOptions={deviceOptions}
                                activeTemplate={activeIndex}
                                selectedLayerId={selectedLayerId}
                                simplify={renderSimplify}
                                onActiveTemplateChange={setActiveTemplate}
                                onSelectCanvas={handleSelectCanvas}
                                onTransformChange={handleTransformChange}
                                onLayerTransformChange={patchLayerById}
                                onSelectLayer={handleSelectLayer}
                                onDuplicateTemplate={handleDuplicateTemplate}
                                onRemoveTemplate={handleRemoveTemplate}
                                onRenderError={(message) =>
                                    setApplyError(message ? t("渲染失败：{1}", [message]) : "")
                                }
                            />
                        </main>
                        <div style={{ width: "var(--editor-divider-width)", background: "var(--color-editor-divider)" }} />
                        <Inspector
                            mode={inspectorMode}
                            layer={selectedLayer}
                            onLayerPatch={handleLayerPatch}
                            onAssetUpload={(file) => void handleAssetReplace(file)}
                            onAssetFlip={(axis) => void handleAssetFlip(axis)}
                            onMaskUpload={(file) => void handleMaskUpload(file)}
                            onFontUpload={(file) => void handleFontUpload(file)}
                            onFitTextBox={() => void handleFitTextBox()}
                            onClearMask={() => handleLayerPatch({ mask: undefined })}
                            canvas={expandedActiveTemplate}
                            onCanvasPatch={handleCanvasPatch}
                            deviceOptions={deviceOptions}
                            deviceOptionsLoading={deviceOptionsLoading}
                            deviceOptionsError={deviceOptionsError}
                            wallpaperTransform={{
                                scale: transformControls.scale,
                                rotation: transformControls.rotation,
                                onScaleChange: (patch) => handleTransformPatch({ scale: patchControlMerge(transformControls.scale, patch) }),
                                onRotationChange: (patch) => handleTransformPatch({ rotation: patchControlMerge(transformControls.rotation, patch) }),
                            }}
                            onRenderSimplifyChange={setRenderSimplify}
                        />
                    </WallpaperEditorErrorBoundary>
                ) : (
                    <JsonSourcePanel
                        value={jsonDraft}
                        issues={jsonIssues}
                        onChange={(value) => {
                            setJsonDraft(value);
                            const { issues } = parseAndValidate(value, baseUrl);
                            setJsonIssues(issues);
                        }}
                        onApply={handleApplyJson}
                        onDiscard={handleDiscardJson}
                    />
                )}
            </div>

            <AlertDialog.Root
                open={pendingDelete !== null}
                onOpenChange={(open) => {
                    if (!open) setPendingDelete(null);
                }}
            >
                <AlertDialog.Content maxWidth="420px">
                    <AlertDialog.Title>
                        {pendingDelete?.kind === "template" ? t("删除设备") : t("删除图层")}
                    </AlertDialog.Title>
                    <AlertDialog.Description size="2">
                        {t("确定删除“")}{pendingDelete?.name ?? t("当前项目")}{t("”吗？删除后可以撤销。")}</AlertDialog.Description>
                    <div className="mt-4 flex justify-end gap-2">
                        <AlertDialog.Cancel>
                            <Button variant="soft" color="gray">{t("取消")}</Button>
                        </AlertDialog.Cancel>
                        <AlertDialog.Action>
                            <Button color="red" onClick={handleConfirmDelete}>{t("确认删除")}</Button>
                        </AlertDialog.Action>
                    </div>
                </AlertDialog.Content>
            </AlertDialog.Root>

            {/* hidden file input used by asset-layer creation */}
            <input
                ref={assetInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleAssetChosen(file);
                    e.target.value = "";
                }}
            />
        </div>
    );
}

function patchControlMerge(
    current: unknown,
    patch: Partial<{ default: number; min: number; max: number; step: number; adjustable: boolean }>,
): unknown {
    if (typeof current === "number") {
        return patch.default !== undefined ? patch.default : current;
    }
    const base = (current && typeof current === "object" ? current : { default: 0 }) as Record<string, unknown>;
    return { ...base, ...patch };
}
