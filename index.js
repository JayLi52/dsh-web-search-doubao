/**
 * `dsh-web-search-doubao`: registers a Doubao (ByteDance feedcoop
 * `global_search`) backed `WebSearchProvider` with `ctx.web`.
 *
 * A function/namespace plugin (NOT a default-export service): a search
 * provider does not own the `ctx.web` key — it registers INTO the seam's
 * provider registry, exactly as `@deepseek-ai/dsh-web-search-exa` does.
 *
 * Deliberately zero runtime imports: as an out-of-tree profile plugin this
 * package resolves from its install location, where the harness workspace
 * packages are not guaranteed to be importable. Errors are thrown as plain
 * `Error`s — the `ctx.web` runtime surfaces provider failures as
 * `WEB_PROVIDER_ERROR` — and the config schema is an inline Standard Schema
 * v1 validator (Cordis accepts any Standard Schema implementation).
 */

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-search-doubao'

/** The web seam this provider registers into. */
export const inject = ['web']

/** Stable id this provider registers under. */
export const DOUBAO_PROVIDER_ID = 'doubao'

/** Default feedcoop search endpoint; `/search_api/global_search` is the operation. */
export const DOUBAO_DEFAULT_BASE_URL = 'https://open.feedcoopapi.com'

const SEARCH_PATH = '/search_api/global_search'
const USER_AGENT = 'dsh-web-search-doubao/0.1.0'

const CONFIG_DEFAULTS = Object.freeze({
  /** Bearer token. Falls back to `$<apiKeyEnv>`. Empty → provider unavailable. */
  apiKey: '',
  /** Environment variable holding the bearer token. */
  apiKeyEnv: 'DOUBAO_SEARCH_API_KEY',
  /** Endpoint base; the search path is appended. */
  baseURL: DOUBAO_DEFAULT_BASE_URL,
  /** Default `DocCount` when a request carries no `maxResults`. */
  docCount: 10,
  /** `MaxSnippetLength` sent per request. */
  maxSnippetLength: 300,
})

function configIssue(message) {
  return { issues: [{ message }] }
}

/**
 * Inline Standard Schema v1 validator for the plugin config. All fields are
 * optional; `apply` fills env-var and constant defaults.
 */
export const Config = {
  '~standard': {
    version: 1,
    vendor: 'dsh-web-search-doubao',
    validate(value) {
      if (value === null || value === undefined) return { value: { ...CONFIG_DEFAULTS } }
      if (typeof value !== 'object' || Array.isArray(value)) {
        return configIssue('config must be an object')
      }
      const out = { ...CONFIG_DEFAULTS }
      for (const key of Object.keys(CONFIG_DEFAULTS)) {
        if (value[key] !== undefined) out[key] = value[key]
      }
      for (const key of ['apiKey', 'apiKeyEnv', 'baseURL']) {
        if (typeof out[key] !== 'string') return configIssue(`${key} must be a string`)
      }
      for (const key of ['docCount', 'maxSnippetLength']) {
        if (!Number.isInteger(out[key]) || out[key] <= 0) {
          return configIssue(`${key} must be a positive integer`)
        }
      }
      return { value: out }
    },
  },
}

/**
 * Map one feedcoop `Documents[]` entry to a normalized source. Entries
 * without a URL are dropped; snippet text parts are joined with newlines;
 * `DocumentInfo.PublishTime` (ISO-8601) becomes `publishedAt`.
 */
export function mapDoubaoDocument(doc) {
  if (doc === null || typeof doc !== 'object' || typeof doc.Url !== 'string' || doc.Url.length === 0) {
    return undefined
  }
  const snippet = Array.isArray(doc.Snippet)
    ? doc.Snippet
      .filter(part => part?.Type === 'text' && typeof part.Text === 'string' && part.Text.trim().length > 0)
      .map(part => part.Text.trim())
      .join('\n')
    : ''
  const publishTime = doc.DocumentInfo?.PublishTime
  return {
    url: doc.Url,
    ...typeof doc.Title === 'string' && doc.Title.length > 0 ? { title: doc.Title } : {},
    ...snippet.length > 0 ? { snippet } : {},
    ...typeof publishTime === 'string' && publishTime.length > 0 ? { publishedAt: publishTime } : {},
  }
}

/**
 * Map the feedcoop response envelope to a normalized search result. The seam
 * owns the final `maxResults` truncation, so this provider reports
 * `truncated: false`.
 */
export function mapDoubaoResponse(payload) {
  const docs = payload?.Result?.Documents
  const sources = Array.isArray(docs)
    ? docs.map(mapDoubaoDocument).filter(source => source !== undefined)
    : []
  return { sources, truncated: false }
}

/** True for a fetch/`AbortSignal` abort, rethrown as-is for the seam. */
function isAbortError(error) {
  return error instanceof DOMException && error.name === 'AbortError'
}

/** The Doubao-backed search provider. */
export class DoubaoSearchProvider {
  constructor(options) {
    this.id = DOUBAO_PROVIDER_ID
    this.options = options
  }

  available() {
    return this.options.apiKey.length > 0 && URL.canParse(this.options.baseURL)
  }

  async search(request, signal) {
    let response
    try {
      response = await fetch(`${this.options.baseURL}${SEARCH_PATH}`, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'authorization': `Bearer ${this.options.apiKey}`,
          'content-type': 'application/json',
          'accept': 'application/json',
          'user-agent': USER_AGENT,
        },
        body: JSON.stringify({
          Query: request.query,
          DocCount: request.maxResults ?? this.options.docCount,
          MaxSnippetLength: this.options.maxSnippetLength,
          MaxImageCountPerDoc: 0,
        }),
        ...signal !== undefined ? { signal } : {},
      })
    } catch (error) {
      if (isAbortError(error)) throw error
      throw new Error(`Doubao search request failed: ${String(error)}`)
    }

    if (!response.ok) {
      throw new Error(`Doubao API error (HTTP ${response.status})`)
    }

    try {
      const payload = await response.json()
      // feedcoop reports auth/config failures as HTTP 200 with an error
      // envelope and `Result: null`; surface them instead of mapping to an
      // empty result set.
      const meta = payload?.ResponseMetadata?.Error
      if (meta !== null && typeof meta === 'object' && typeof meta.Code === 'string') {
        throw new Error(`Doubao API error: ${meta.Code} (${meta.Message ?? 'unknown'})`)
      }
      return mapDoubaoResponse(payload)
    } catch (error) {
      if (isAbortError(error)) throw error
      if (error instanceof Error && error.message.startsWith('Doubao API error:')) throw error
      throw new Error(`Doubao returned an unprocessable response body: ${String(error)}`)
    }
  }
}

/** Register the Doubao search provider with `ctx.web`. */
export function apply(ctx, config) {
  const cfg = config ?? CONFIG_DEFAULTS
  const apiKey = cfg.apiKey !== ''
    ? cfg.apiKey
    : process.env[cfg.apiKeyEnv] ?? ''
  ctx.web.registerSearchProvider(new DoubaoSearchProvider({
    apiKey,
    baseURL: cfg.baseURL,
    docCount: cfg.docCount,
    maxSnippetLength: cfg.maxSnippetLength,
  }))
}
