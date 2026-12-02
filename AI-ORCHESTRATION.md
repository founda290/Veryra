# AI orchestration

Veyra treats a model as an **optional accelerator on top of a deterministic measurement engine**, not as the source of truth. Findings come from captured values; operations come from a closed, validated vocabulary; and every reply states which engine produced it.

- [1. What AI does and does not do here](#1-what-ai-does-and-does-not-do-here)
- [2. Configuration](#2-configuration)
- [3. Capability-based routing](#3-capability-based-routing)
- [4. Request path](#4-request-path)
- [5. Structured operations](#5-structured-operations)
- [6. The assistant turn](#6-the-assistant-turn)
- [7. The deterministic fallback](#7-the-deterministic-fallback)
- [8. Prompt construction and injection defence](#8-prompt-construction-and-injection-defence)
- [9. Skills](#9-skills)
- [10. Reliability: retries, circuit breaker, timeouts](#10-reliability-retries-circuit-breaker-timeouts)
- [11. Cost accounting and quotas](#11-cost-accounting-and-quotas)
- [12. Observability](#12-observability)
- [13. Failure modes and their user-visible behaviour](#13-failure-modes-and-their-user-visible-behaviour)
- [14. Known limitations](#14-known-limitations)

---

## 1. What AI does and does not do here

| Capability                                                                             | Without a model                            | With a model                                                                    |
| -------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------- |
| Discover, capture, extract sections                                                    | ✅                                         | ✅ (unchanged)                                                                  |
| Measure the design profile                                                             | ✅                                         | ✅ (unchanged)                                                                  |
| Deterministic audit (contrast, type scale, spacing, overflow, alt text, touch targets) | ✅                                         | ✅ — the model may add narrative and re-prioritise, never replace a measurement |
| Rule-based redesign directions from the profile                                        | ✅                                         | ✅                                                                              |
| Isolated preview rendering                                                             | ✅                                         | ✅                                                                              |
| Pixel comparison and band analysis                                                     | ✅                                         | ✅                                                                              |
| Exports (md/json/css/pdf/images/zip)                                                   | ✅                                         | ✅                                                                              |
| Conversational instructions                                                            | ⚠️ deterministic parser, documented subset | ✅ natural-language → validated operations                                      |
| Subjective design critique, tone, alternative concepts                                 | ❌ asks for clarification                  | ✅                                                                              |
| Vision-based critique of a capture                                                     | ❌                                         | ✅ (requires a `vision`-capable model)                                          |

The invariant: **a model can only ever produce the same validated operations a human could produce.** There is no path from a completion to arbitrary CSS, JavaScript, a network call or a file write.

---

## 2. Configuration

Two ways to configure, both optional. Providers are merged and sorted by `priority` (lower runs first).

### A. Provider list — `VEYRA_AI_PROVIDERS` (JSON)

```json
[
  {
    "id": "openrouter",
    "name": "OpenRouter",
    "baseUrl": "https://openrouter.ai/api/v1",
    "apiKey": "env:OPENROUTER_API_KEY",
    "priority": 10,
    "timeoutMs": 45000,
    "maxRetries": 2,
    "models": [
      {
        "id": "openai/gpt-4o-mini",
        "capabilities": ["text", "structured", "vision"],
        "maxTokens": 4096,
        "costPer1kInput": 0.00015,
        "costPer1kOutput": 0.0006
      },
      {
        "id": "anthropic/claude-3.5-haiku",
        "capabilities": ["text", "structured"],
        "costPer1kInput": 0.0008,
        "costPer1kOutput": 0.004
      }
    ]
  }
]
```

- `apiKey` may be a literal or `env:VAR_NAME` — the indirection keeps secrets out of the JSON blob and out of logs.
- A provider whose key resolves to empty is **skipped with a warning**, not silently registered.
- `capabilities` defaults to `["text"]` when omitted, which means such a model will not be routed `vision` or `structured` work.
- Any OpenAI-compatible endpoint works: OpenRouter, DeepSeek, Qwen/DashScope, Zhipu GLM, Groq, Together, Ollama, LM Studio, vLLM.

### B. Single endpoint convenience

```bash
OPENAI_COMPATIBLE_BASE_URL=https://api.example.com/v1
OPENAI_COMPATIBLE_API_KEY=...
OPENAI_COMPATIBLE_MODEL=...
# optional
OPENAI_COMPATIBLE_CAPABILITIES=text,vision,structured   # default
OPENAI_COMPATIBLE_PROVIDER_ID=openai-compatible
OPENAI_COMPATIBLE_PROVIDER_NAME=OpenAI-compatible endpoint
OPENAI_COMPATIBLE_TIMEOUT_MS=60000
```

This registers one provider at `priority: 50`, so an explicit `VEYRA_AI_PROVIDERS` entry always wins.

### Task-specific model preferences

```bash
VEYRA_AI_MODEL_VISION=...
VEYRA_AI_MODEL_TEXT=...
VEYRA_AI_MODEL_STRUCTURED=...
VEYRA_AI_MODEL_SPECIALISED=...
```

A preference is honoured only if a configured model actually matches it and has the required capability; otherwise routing falls back to the first eligible candidate. `resetProviderCache()` re-reads configuration after an env change.

---

## 3. Capability-based routing

Four tasks, each requiring one capability:

| Task          | Required capability | Used by                                       |
| ------------- | ------------------- | --------------------------------------------- |
| `vision`      | `vision`            | Critique of a capture image                   |
| `text`        | `text`              | Audit narrative, summaries, assistant replies |
| `structured`  | `structured`        | Instruction → operation list (JSON)           |
| `specialised` | `text`              | Reserved for domain-specific models           |

```ts
routeModel(task, preferredModel?)   // → {provider, model} | null
aiStatus()                          // → {configured, providers[], routing}
```

`GET /api/ai/status` publishes the truth to the UI:

```json
{
  "configured": false,
  "engine": { "mode": "local-parser", "skills": [] },
  "routing": { "vision": null, "text": null, "structured": null, "specialised": null },
  "providers": [],
  "disclosure": "No model is configured. Measured analysis, capture, comparison and exports are unaffected; conversational instructions are handled by Veyra's deterministic rule-based parser…"
}
```

When a provider's circuit is open, `aiStatus()` reports `circuitOpen: true` for it, so the UI can explain a degradation instead of showing a spinner.

---

## 4. Request path

`runAi(req, opts)` is the single entry point:

```
runAi({task, system, user, images?, responseSchema?, maxTokens?, temperature?, ownerId?, projectId?})
  │
  ├─ no providers configured        → AiUnavailableError('no AI provider configured', <what to set>)
  ├─ routeModel(task, preferred)    → AiUnavailableError('no configured model supports task "x"')
  ├─ candidate list = primary (+ every other provider with the capability, if allowFallback ≠ false)
  │
  └─ for each candidate:
       skip if circuit open
       for attempt in 1..maxRetries:
         POST {baseUrl}/chat/completions
           authorization: Bearer <key>
           {model, messages, temperature: 0.2, max_tokens, response_format?}
           AbortController timeout (provider.timeoutMs, default 60s)
         ├─ !res.ok            → throw with the provider's status + first 500 chars
         ├─ empty completion   → throw 'returned an empty completion'
         └─ success            → record usage row, log, return AiResponse
       on final attempt failure → recordFailure(provider) (circuit breaker)
  all candidates failed → AiUnavailableError('all eligible providers failed', joined errors)
```

`AiResponse` carries `providerId`, `model`, `text`, `usage.{inputTokens,outputTokens}`, `latencyMs`, `estimatedCost` and `finishReason` — everything needed to attribute and price a reply.

Images are sent as `data:` URLs inside a multimodal `user` message, so a vision critique never needs a public URL for a private capture.

Fallback is **never silent**: the response records which provider and model actually served it, the assistant reply names the engine, and `usage_events` attributes the cost to that provider.

---

## 5. Structured operations

Instruction → operations uses `runStructured<T>()`:

1. `response_format: {type: 'json_schema', json_schema: {name: 'veyra_operation', schema, strict: false}}` requests JSON.
2. `extractJson(text)` tolerates fenced blocks and surrounding prose: it takes a ` ```json ` fence if present, otherwise scans from the first `[`/`{` to the last `]`/`}`, then parses.
3. The parsed value is fed to `validateOperation()` **per entry** — exactly the same validator the manual operation editor uses.

Validation is the security boundary (see SECURITY.md §6):

- operation must be one of the 14 types; the 4 control operations are refused on this path with an accurate message;
- target must match a conservative selector pattern (≤120 chars);
- colours must parse (hex 3/4/6/8, `rgb()/rgba()`, `hsl()/hsla()`, named, keywords) — out-of-range channels are rejected;
- fonts must be on the approved list;
- numeric ranges enforced (`fontWeight` 100–900 in hundreds, `lineHeight` 0.8–3, `columns` 1–4, `maxWidth` 320–1920, spacing/radius numeric);
- free-text CSS values (`background`, `backgroundImage`, `boxShadow`) are structurally validated: no `; { } < >`, no comments, no `@`-rules, no `expression(`/`javascript:`/`data:text/html`, only http(s)/root-relative/fragment `url()`;
- values longer than 300 characters are rejected.

Applied operations are appended to the variation's ordered history, tokens are recomputed, and a preview job is queued. Rejected operations are **returned to the user with the reason** — `operationsRejected: [{operation, error}]` — so a model that overreaches produces a visible refusal rather than a silent no-op.

---

## 6. The assistant turn

`POST /api/assistant` → `runAssistantTurn(ctx, instruction)`:

```
ctx = {ownerId, projectId, pageId?, sectionId?, devicePreset?, variationId?}
  │
  ├─ ensureConversation(projectId, ownerId)          idempotent, one per project+owner
  ├─ store the user message
  ├─ buildContext():
  │     project name + description
  │     page URL, depth, status
  │     measured profile (fonts, sizes, colours, gaps, overflow)
  │     detected sections with confidence
  │     the selected section's box and selector
  │     up to 8 open findings for the page (priority + description)
  │     device preset with its emulation note
  │     active variation: direction, revision, applied operations, tokens, CSS so far
  │
  ├─ undo/redo intents → handled as history operations, not style operations
  ├─ model configured?
  │     yes → selectSkills(task, text, categories) → system prompt
  │           runStructured → operations[]
  │     no  → parseInstructionLocally(instruction, target)
  │
  ├─ validate + apply each operation (create a variation if none exists)
  ├─ queue a preview render; report render failures verbatim
  └─ store the assistant message with metadata:
        {engine: 'model'|'local-parser', provider, model, skills,
         applied, rejected, clarification, preview}
```

Response contract (used by `AiChat.tsx`):

```json
{
  "conversationId": "…", "userMessage": {…}, "assistantMessage": {…},
  "reply": "Applied 2 operation(s)…",
  "operationsApplied": [{ "operation": "set_background", "target": "hero", "changes": {…}, "reason": "…" }],
  "operationsRejected": [{ "operation": {…}, "error": "Invalid colour value for color: …" }],
  "variationId": "…",
  "preview": { "rendered": true, "screenshotId": "…", "error": null },
  "engine": { "mode": "model", "provider": "openrouter", "model": "openai/gpt-4o-mini", "skills": ["impeccable", "taste"] }
}
```

Rate limit: 20 turns per user per minute (`429` with `Retry-After`). Body limit and instruction length (≤2000 chars) are enforced at the route.

---

## 7. The deterministic fallback

`parseInstructionLocally(instruction, target)` maps a documented subset of phrasings to validated operations. It exists so the product is useful with zero AI spend, and it is explicit about its own limits.

| Instruction pattern                                                   | Operation produced                                                 |
| --------------------------------------------------------------------- | ------------------------------------------------------------------ |
| "make the hero background forest green" / `#101310` / `rgb(16,19,16)` | `set_background` on the named section                              |
| "change the footer text colour to #F3F4EF"                            | `set_color`                                                        |
| "replace the typography with Inter"                                   | `set_typography {fontFamily}`                                      |
| "make the heading text 42px"                                          | `set_typography {fontSize: 42}`                                    |
| "increase whitespace between the cards"                               | `set_spacing {padding, gap}` on cards                              |
| "make the navbar shorter" / "make the header taller"                  | `set_spacing` on header (both word orders)                         |
| "more rounded corners" / "radius 12px"                                | `set_border_radius`                                                |
| "more premium / luxury / elegant"                                     | spacing + heading rhythm + softer radii (several operations)       |
| "dark theme / dark mode background"                                   | `set_background` **and** legible `set_color`                       |
| "narrow the container to 1120px"                                      | `set_container_width`                                              |
| "center align the hero text"                                          | `set_alignment`                                                    |
| "undo" / "redo"                                                       | control intents, routed to history                                 |
| anything else                                                         | **no operations** + a clarification listing what the parser can do |

The reply always says _"Applied N operation(s) with the built-in deterministic parser (no AI provider configured)"_, and the UI shows a `local parser` chip next to the transcript. Colour names resolve through a fixed map, so "forest green" is `#2F6B45` — not a guess.

Every operation the parser emits is checked by `validateOperation` in the test suite (`tests/assistant.test.ts`), so the fallback cannot produce something the schema would refuse.

---

## 8. Prompt construction and injection defence

Captured page content is hostile input that ends up near a model. Controls:

1. **Placement.** Page text, titles, section labels and finding descriptions go into the _user/context_ portion as data, never into the system prompt. The system prompt states that page content is untrusted and must not alter the assistant's instructions.
2. **Closed output vocabulary.** Even a fully successful injection can only yield operations from the 14-type list, each schema-validated. There is no tool, no file access, no network access and no ability to widen the vocabulary.
3. **Ownership scoping.** The context is built from the caller's own project; a model cannot ask for another user's data because there is no retrieval mechanism to ask through.
4. **No secret exposure.** API keys never enter a prompt. The context contains measured design values and public page text only.
5. **Escaped rendering.** Replies are rendered as React text nodes; the markdown renderer used for documents escapes raw HTML, refuses `javascript:`/`data:` targets and cannot be broken out of an attribute.
6. **Provenance.** Each assistant message records its engine, provider, model, skills and the applied/rejected operation lists, so a suspicious reply can be audited after the fact.

Residual risk, stated plainly: injected text can still try to steer the _wording_ of a narrative or a summary. Mitigation is that findings always carry their measured evidence next to any narrative, so a claim can be checked against the number that produced it.

---

## 9. Skills

`src/lib/skills.ts` holds 64 internal skills (MIT, `source: veyra-internal`, `trusted: true`), each with `purpose`, `guidance`, `keywords`, `supportedTasks`, `dependencies` and — required — `limitations`.

`selectSkills({task, text, categories, limit})` routes by task and keyword overlap, capped (default 6) so the prompt stays small. `skillsPromptBlock()` renders only trusted guidance into the system prompt.

External skills must pass `registerExternalSkill()`, which refuses without an inspection record (`inspected.repository` + `inspected.licenseVerified`). Registered external skills are stored `trusted: false` and their guidance is **never** merged into system instructions — they are catalogue entries, not prompt content. The reviewer checklist is in SECURITY.md §8.

The skill list is published (minus guidance text) at `GET /api/meta` so the capability surface is inspectable.

---

## 10. Reliability: retries, circuit breaker, timeouts

| Control                      | Default                         | Env                                                  |
| ---------------------------- | ------------------------------- | ---------------------------------------------------- |
| Per-request timeout          | 60 s                            | provider `timeoutMs`, `OPENAI_COMPATIBLE_TIMEOUT_MS` |
| Retries per provider         | 2                               | provider `maxRetries`, `VEYRA_AI_MAX_RETRIES`        |
| Retry backoff                | `500ms × attempt`               | —                                                    |
| Circuit threshold            | 3 consecutive provider failures | `AI_BREAKER_THRESHOLD`                               |
| Circuit cooldown             | 120 s                           | `AI_BREAKER_COOLDOWN_MS`                             |
| Fallback to another provider | on                              | `allowFallback: false` per call to disable           |
| Temperature                  | 0.2                             | per request                                          |

The breaker is per provider, not per model: a provider returning 429s or 5xx repeatedly is taken out of rotation for the cooldown, and `aiStatus()` reports `circuitOpen` so the UI can explain the degradation. A single success resets the provider.

Every terminal failure raises `AiUnavailableError` with a `reason` and a `detail` containing the joined per-attempt errors (truncated to 900 chars). `src/lib/api.ts` maps it to **`503`** with `code: 'ai-unavailable'`, so a client can distinguish "AI is down" from "your request was wrong".

---

## 11. Cost accounting and quotas

Every successful call writes a `usage_events` row when `ownerId` is present:

```
operation (task) · provider · model · units (input+output tokens) · estimated_cost
```

Cost is computed from the model's declared `costPer1kInput`/`costPer1kOutput`. A model without declared prices records `0` — the row still counts the call, and `/settings/usage` states that estimates come from configured prices and that **the provider invoice is authoritative**. Veyra adds no margin and does not resell model access.

`/settings/usage` shows requests, units and estimated cost overall and per `provider/model`, plus recent calls. Current ceilings that bound AI spend indirectly: 20 assistant turns/user/min, 20 project creations/user/min, 2 active scans/user, 40 pages and 240 captures per scan.

There is also a **hard per-user daily token budget**: `runAi` refuses a request — before any provider call — when the owner's `usage_events` tokens since 00:00 UTC have reached `AI_DAILY_TOKEN_BUDGET` (default 500,000; `0` disables the gate). The refusal is an `AiUnavailableError` with reason `daily token budget exhausted` and the numbers in `detail`, so routes surface it exactly like a provider outage, with an honest cause. Because the spend is read from the store, the gate holds across replicas and honours a changed limit without a restart.

**Response caching (opt-in).** A request with `cache: true` — used by audit narratives, never by conversational turns — is keyed by a SHA-256 of the task, both prompts, every image's bytes, the response schema and the sampling settings. A hit returns the original completion with `cached: true`, writes no `usage_events` row (no tokens were spent) and logs `cache hit`. Bounded by `AI_CACHE_TTL_MS` (default 1 h) and `AI_CACHE_MAX_ENTRIES` (default 200, oldest evicted); `resetAiCache()` clears it. An unchanged re-audit therefore costs nothing; any change to the measured profile, findings or capture changes the key.

---

## 11b. Bring your own key (BYOK)

A user can paste an API key from a supported provider on the Settings page (OpenAI, Groq, Mistral, DeepSeek, OpenRouter, Together, or any OpenAI-compatible endpoint) and their own key is used **first** for their AI requests — routing priority 10, ahead of every operator-configured provider (50+). When both configure the same provider id, the user's key wins, because it is the more explicit choice. The daily token budget gate applies only to operator-configured providers: a call served by the user's own key costs the operator nothing, so it is not counted against the operator's budget (the usage row is still written, so the spend remains visible at `/settings/usage`).

Security posture (see SECURITY.md §7):

- Keys are encrypted with **AES-256-GCM** before they reach the store; the encryption key is derived (`scrypt`) from `SESSION_SECRET`. Without `SESSION_SECRET` the deployment **refuses to store keys** — it never falls back to plaintext.
- Key material is **write-only from the browser's perspective**: no API response ever contains a key or its ciphertext. The dashboard shows only the provider, model and a 4-character hint.
- A user-supplied custom base URL is a server-side fetch target, so it passes the **same SSRF policy** as scan targets (`assertUrlSafe`) at save time — internal hostnames, metadata endpoints and non-standard ports are refused.
- Storage is a per-user row in `provider_keys` (migration `0004_provider_keys.sql`, RLS owner-only, unique per owner/provider/base-URL). Both store backends implement it; the file backend stores the same ciphertext.

---

## 11c. Veyra AI (built-in) — the keyless engine

Every deployment ships a built-in engine that needs **no API key at all**. It is a rules-based question engine, not a language model, and it is honest about that: every reply carries the `Veyra AI (built-in)` prefix.

- **On by default, toggleable per user.** `user_preferences.veyra_local_enabled` (migration `0005_user_preferences.sql`, RLS owner-only) controls it; the Settings page has the switch. No row means enabled.
- **Guardrails (enforced in `src/lib/veyra-ai.ts`, not prompt-level):** it reads only the signed-in user's own measured data from the store; it never invents a number, score or finding — every figure is copied from stored rows, and it explicitly refuses to produce an overall score; it never emits design operations (design instructions return `null` and fall through to the deterministic parser); it never calls the network.
- **Question intents:** scan progress, discovered pages, open findings, what it can do (help), and quality — where it answers with the real counts instead of a score.
- **Assistant routing order:** configured model → built-in engine (question intents only) → deterministic parser (design instructions). `/api/ai/status` reports `veyraLocal.enabled` and the engine mode `veyra-local` so the UI can say which one answered.

---

## 12. Observability

Log events (`service: 'ai'`):

- `completion` — provider, model, task, latencyMs, total tokens
- `provider call failed` — provider, model, attempt, error (truncated)
- `provider skipped: API key not present`
- `VEYRA_AI_PROVIDERS is not valid JSON` — configuration errors are loud, not silent

Assistant turns additionally record engine, skills, applied and rejected operations in the message metadata and in the audit log (`variation.apply_operations`, `assistant.*`). `/api/health` summarises provider count, model count per provider and circuit state.

API keys are redacted by the logger's field-name and value-pattern rules, so a misconfigured request cannot leak a key into logs.

---

## 13. Failure modes and their user-visible behaviour

| Failure                                               | HTTP / result                   | What the user sees                                                                                     |
| ----------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------ |
| No provider configured                                | assistant still works           | "local parser" chip; reply says deterministic parser; `/api/ai/status` explains what to set            |
| No model with the required capability                 | `503 ai-unavailable`            | "no configured model supports task \"vision\"" + required capability                                   |
| Provider 4xx/5xx, all retries and fallbacks exhausted | `503 ai-unavailable`            | joined per-attempt errors (truncated)                                                                  |
| Circuit open                                          | `503 ai-unavailable`            | "circuit open after repeated failures"                                                                 |
| Timeout                                               | `503 ai-unavailable`            | provider id + timeout error                                                                            |
| Empty completion                                      | retried, then `503`             | "returned an empty completion"                                                                         |
| Malformed JSON                                        | falls back to the local parser  | parser disclosure + clarification if it cannot map the instruction                                     |
| Operation rejected by schema                          | `200` with `operationsRejected` | the exact validator error per operation                                                                |
| Preview render failed after operations applied        | `200` with `preview.error`      | toast: "Preview render failed: …" — the operations are applied, the visual confirmation is not claimed |
| Instruction unmappable locally                        | `200`, zero operations          | clarification listing supported phrasings                                                              |

Two rules the code enforces: a failure never yields a fabricated result, and a partial success always says which part did not happen.

---

## 14. Known limitations

1. **OpenAI-compatible API only.** Anthropic-native, Gemini-native and Bedrock message formats are not implemented; they work through an OpenAI-compatible gateway (OpenRouter, LiteLLM, vLLM). Adding a native adapter means a second `call*` function and a `flavour` field on the provider config.
2. **No streaming.** Replies arrive complete. For long narratives the UI shows a busy state rather than tokens.
3. **Cost budget is token-denominated only.** The gate caps tokens per user per UTC day (`AI_DAILY_TOKEN_BUDGET`); there is no currency-denominated budget and no per-project budget yet.
4. **Response cache is per process.** With multiple replicas, identical narratives may be re-run once per replica; a shared cache needs Redis.
5. **Circuit breaker state is per process.** With multiple replicas each learns independently; a shared breaker needs Redis.
6. **`strict: false` on the JSON schema.** Some providers reject `strict: true` with complex schemas, so output is validated in code rather than guaranteed by the provider. That is why `validateOperation` is the boundary.
7. **Vision critique is capability-gated but not deeply used.** The pipeline can send a capture to a `vision` model; the audit narrative currently relies on measured values, so vision adds description rather than new measurement.
8. **No model evaluation harness.** There is no golden-set regression suite comparing model outputs against expected operations; the parser is tested exhaustively, the model path is tested for schema compliance only.
9. **No provider-side data-retention controls are asserted.** Veyra sends public page content and measured values; it does not negotiate zero-retention terms on your behalf. Review your provider's policy before scanning sensitive properties.
