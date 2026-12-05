const DEFAULT_API_BASE = "https://astrobox-api.astralsight.space";
const MAINLAND_API_BASE = "https://asastrobox-api.waterflames.cn";
let apiBase = DEFAULT_API_BASE;

export function setEmbeddedApiBase(base: string | undefined) {
    apiBase = base === MAINLAND_API_BASE ? MAINLAND_API_BASE : DEFAULT_API_BASE;
}

export const ASTROBOX_SERVER_CONFIG = {
    get serverUrl() {
        return apiBase;
    },
};
