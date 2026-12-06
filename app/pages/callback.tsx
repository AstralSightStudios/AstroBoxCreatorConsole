import { useCcI18n } from "~/i18n/core";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { SDK, persistAstroboxAccount } from "~/logic/account/astrobox";
import { ASTROBOX_SERVER_CONFIG } from "~/config/abserver";
import { getSelfUserInfo } from "~/api/astrobox/auth";

type TokenResponse = {
    error?: string;
    token?: string;
    refreshToken?: string;
};

export default function LoginCallback() {
  const { t } = useCcI18n();
    const [message, setMessage] = useState("Redirecting...");
    const [hasError, setHasError] = useState(false);
    const handledRef = useRef(false);
    const navigate = useNavigate();

    useEffect(() => {
        if (handledRef.current) {
            return;
        }
        handledRef.current = true;

        async function handleCallback() {
            try {
                setMessage("Requesting for token...");
                const tokenResponse = (await SDK.signin(
                    ASTROBOX_SERVER_CONFIG.serverUrl,
                )) as TokenResponse;

                if (!tokenResponse?.token) {
                    const errMsg = tokenResponse?.error || t("拿不到token。");
                    throw new Error(errMsg);
                }

                if (!tokenResponse.refreshToken) {
                    console.warn(
                        "[astrobox] login response missing refreshToken; automatic token refresh will not be available",
                    );
                }

                setMessage("Loading account information...");
                const profile: any = await getSelfUserInfo(tokenResponse.token);

                persistAstroboxAccount(profile, tokenResponse.token, tokenResponse.refreshToken);
                setMessage("Success!");
                window.location.replace("/");
            } catch (error) {
                console.error(error);
                const errMessage =
                    error instanceof Error ? error.message : t("登录失败");
                setMessage(errMessage);
                setHasError(true);
            }
        }

        if (window.location.href.includes("code=")) {
            void handleCallback();
        } else {
            setMessage(t("你几把的为什么会缺少授权参数。"));
            setHasError(true);
        }
    }, []);

    return (
        <div
            className="w-full h-screen flex flex-col justify-center items-center gap-3"
            style={{ height: "100dvh", minHeight: "100dvh" }}
        >
            <p className="text-size-large font-bold text-center">
                {hasError ? t("登录失败") : t("正在登录...")}
            </p>
            <p className="text-size-medium text-gray-500">{message}</p>
            {hasError && (
                <button
                    onClick={() => navigate("/")}
                    className="mt-2 px-4 py-2 rounded-xl corner-rounded border border-white/10 bg-nav-item text-sm font-medium text-white hover:bg-nav-item-hover transition"
                >
                    {t("返回主页")}</button>
            )}
        </div>
    );
}
