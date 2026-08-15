# dsh-web-search-doubao

中文 | [English](#english)

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（`dsh`）的**豆包联网搜索插件**：把字节跳动 feedcoop `global_search` API 接入 `ctx.web` 能力接缝，替换/补充内置的搜索提供方。

这是一个**树外 bundle 插件**（out-of-tree bundle）：向 `ctx.web` 注册一个 `WebSearchProvider`，并自带 `cordis.patch.yml` 层，装入 profile 后自动挂载。**零运行时依赖**，不修改任何 harness 源码。

## 安装

前提：已有一个可用的 DeepSeek Harness 检出（源码运行）或安装。在 harness 仓库根目录执行：

```sh
# 方式一：从 git 直接安装
dsh plugin --profile web add github:JayLi52/dsh-web-search-doubao

# 方式二：本地检出后安装
git clone https://github.com/JayLi52/dsh-web-search-doubao.git
dsh plugin --profile web add ./dsh-web-search-doubao
```

（源码运行方式下用 `pnpm dsh plugin ...`。）安装会把本包链接进 `web` profile，并将其 bundle 层加入 `dsh.profile.bundles`。

## 配置

安装只完成"挂载"，还要做两件事：**给 token** 和**切换选择**。编辑 `$DSH_HOME/profiles/web/cordis.patch.yml`（Windows 上通常是 `C:\Users\<你>\.dsh\profiles\web\cordis.patch.yml`）：

```yaml
# 1. 给豆包提供方提供 Bearer token（二选一）：
#    方式 A：直接写进配置
- id: web-search-doubao
  name: dsh-web-search-doubao
  config:
    apiKey: <你的-feedcoop-token>

#    方式 B：走环境变量（在 $DSH_HOME/.env 里写
#    DOUBAO_SEARCH_API_KEY=<token>，则无需上面这段）

# 2. 把 ctx.web 接缝的搜索选择切到 doubao
#    （id 定位的 patch 会整体替换该行 config）
- id: web
  name: '@deepseek-ai/dsh-web'
  config:
    searchProvider: doubao
```

保存即生效（profile patch 有 HMR 热重载）；若用方式 A 改了 bundle 层内容或首次安装，重启 `dsh web`。

验证组合结果：

```sh
dsh --profile web --dump-config | grep -A3 web-search-doubao
```

之后在 Web UI 里让模型联网搜索（`web_search` 工具），走的就是豆包搜索。想切回内置搜索，把 `searchProvider` 改回 `deepseek-official` 即可，无需卸载插件。

## 配置项

| 字段 | 默认值 | 说明 |
|---|---|---|
| `apiKey` | `''` | Bearer token；为空时回退读取 `$<apiKeyEnv>`。两者皆空 → 提供方不可用 |
| `apiKeyEnv` | `DOUBAO_SEARCH_API_KEY` | 存放 token 的环境变量名 |
| `baseURL` | `https://open.feedcoopapi.com` | API 基址 |
| `docCount` | `10` | 请求未带 `maxResults` 时的默认 `DocCount` |
| `maxSnippetLength` | `300` | 每条结果的摘要长度上限（对应 API 的 `MaxSnippetLength`） |

## 映射规则

feedcoop 返回的 `Result.Documents[]` 被规范化为接缝要求的 `WebSearchSource`：

| feedcoop 字段 | 接缝字段 |
|---|---|
| `Url` | `url`（缺失则丢弃该条） |
| `Title` | `title` |
| `Snippet[]` 中 `Type === 'text'` 的 `Text`（换行拼接） | `snippet` |
| `DocumentInfo.PublishTime`（ISO-8601） | `publishedAt` |

`maxResults` 的最终截断由接缝负责；图片类 Snippet 被忽略。

## 常见问题

**`patch: entry "web" not found`** —— patch 文件不是顶层 YAML 数组，或 id 写错。
**搜索报 `WEB_PROVIDER_UNAVAILABLE`** —— token 没配上（`available()` 返回 false），检查 `apiKey` / 环境变量。
**`WEB_PROVIDER_AMBIGUOUS`** —— 注册了多个可用提供方但没配 `searchProvider`，显式指定 id 即可。

---

<a id="english"></a>

# English

A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) web
capability seam (`ctx.web`) search provider backed by the Doubao / ByteDance
feedcoop `global_search` API.

This is an **out-of-tree bundle plugin**: it registers a `WebSearchProvider`
into the `ctx.web` seam and ships a `cordis.patch.yml` layer that mounts
itself when installed into a dsh profile. Zero runtime dependencies; no
harness source changes.

## Install

```sh
dsh plugin --profile web add github:JayLi52/dsh-web-search-doubao
# or from a local checkout:
dsh plugin --profile web add ./dsh-web-search-doubao
```

## Configure

Edit `$DSH_HOME/profiles/web/cordis.patch.yml`:

```yaml
# 1. Supply the bearer token (or set $DOUBAO_SEARCH_API_KEY instead)
- id: web-search-doubao
  name: dsh-web-search-doubao
  config:
    apiKey: <your-feedcoop-token>

# 2. Point the seam's search selection at this provider
- id: web
  name: '@deepseek-ai/dsh-web'
  config:
    searchProvider: doubao
```

Verify with `dsh --profile web --dump-config`.

## Config fields

| Field | Default | Meaning |
|---|---|---|
| `apiKey` | `''` | Bearer token; falls back to `$<apiKeyEnv>`. Empty → provider unavailable. |
| `apiKeyEnv` | `DOUBAO_SEARCH_API_KEY` | Env var holding the bearer token. |
| `baseURL` | `https://open.feedcoopapi.com` | Endpoint base; the search path is appended. |
| `docCount` | `10` | Default `DocCount` when a request carries no `maxResults`. |
| `maxSnippetLength` | `300` | `MaxSnippetLength` sent per request. |

## Mapping

The feedcoop `Result.Documents[]` shape is mapped onto the seam's normalized
`WebSearchSource` (`url` / `title` / `snippet` / `publishedAt`). Snippet text
parts (`Snippet[].Type === 'text'`) are joined with newlines; image parts are
ignored; the seam owns the final `maxResults` truncation.

## License

[MIT](LICENSE)
