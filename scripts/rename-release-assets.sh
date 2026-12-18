#!/bin/bash
# 把各平台构建出的原始安装包名统一为 RC release 附件名：
#   AstroBoxCreatorConsole-<version>-<run>.<attempt>-<arch>.<ext>
#
# 前缀与正式 release 保持一致，中间插入构建号与 attempt 供客户端 Beta 检测解析。
# 参数：资产目录（默认 release-assets）、版本、run number、run attempt。
set -euo pipefail

ASSETS_DIR="${1:-release-assets}"
VERSION="${2:?missing version}"
RUN_NUMBER="${3:?missing run number}"
RUN_ATTEMPT="${4:?missing run attempt}"

PREFIX="AstroBoxCreatorConsole-${VERSION}-${RUN_NUMBER}.${RUN_ATTEMPT}"

if [[ ! -d "$ASSETS_DIR" ]]; then
    echo "目录不存在: $ASSETS_DIR" >&2
    exit 1
fi

cd "$ASSETS_DIR"

# 每种源文件名只允许匹配一个文件，避免误把多个平台的包改成同一个名字。
rename_one() {
    local pattern="$1" target="$2"
    local -a matches=() existing=()
    shopt -s nullglob
    matches=( $pattern )
    shopt -u nullglob
    # 字面量模式（无通配符）即使文件不存在也会被返回，这里按实际存在过滤。
    for candidate in "${matches[@]}"; do
        if [[ -e "$candidate" ]]; then
            existing+=( "$candidate" )
        fi
    done
    matches=( "${existing[@]}" )
    if [[ ${#matches[@]} -eq 0 ]]; then
        echo "跳过（无匹配）: $pattern"
        return 0
    fi
    if [[ ${#matches[@]} -ne 1 ]]; then
        echo "期望唯一匹配，实际 ${#matches[@]} 个: $pattern" >&2
        printf '  %s\n' "${matches[@]}" >&2
        exit 1
    fi
    local src="${matches[0]}"
    if [[ "$src" == "$target" ]]; then
        return 0
    fi
    mv -- "$src" "$target"
    echo "重命名: $src -> $target"
}

rename_one '*.apk'                    "${PREFIX}-universal.apk"
rename_one '*_aarch64.dmg'            "${PREFIX}-aarch64.dmg"
rename_one '*_x64.dmg'                "${PREFIX}-x64.dmg"
rename_one '*_x64-setup.exe'          "${PREFIX}-x64.exe"
rename_one '*_x64_en-US.msi'          "${PREFIX}-x64.msi"
rename_one '*_amd64.deb'              "${PREFIX}-amd64.deb"
rename_one '*_amd64.AppImage'         "${PREFIX}-x86_64.AppImage"
rename_one '*-1.x86_64.rpm'           "${PREFIX}-x86_64.rpm"
rename_one '*-1-x86_64.pkg.tar.zst'   "${PREFIX}-x86_64.pkg.tar.zst"
rename_one 'astrobox-creator-console' "${PREFIX}-linux-x86_64"
