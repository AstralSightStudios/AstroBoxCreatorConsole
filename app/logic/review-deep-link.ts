// 只接受信箱生成的审核链接，登录回调交由账号模块处理。
export function reviewPathFromDeepLink(rawUrl: string): string | null {
    const match = /^astroboxcc:\/\/open\/?\?pr=([1-9]\d*)$/.exec(rawUrl);
    if (!match || !Number.isSafeInteger(Number(match[1]))) return null;
    return `/resreview/detail?pr=${match[1]}`;
}
