import {
  MSG_INFINITE_ITEMS,
  MSG_RESOLVE_CREATOR_REQ,
  MSG_RESOLVE_CREATOR_RES,
} from "@/utils/constants";

/**
 * Unlisted script — injected into the page's main world by the content script
 * via injectScript(). Two jobs:
 *
 *  1. Patch window.fetch to intercept image.getInfinite responses and
 *     postMessage the items back to the isolated content script (creator cache).
 *
 *  2. Answer creator-resolution requests from the content script by calling
 *     image.get *from the page context*. This is essential: CivitAI returns 401
 *     when the same request is made from the extension/background/isolated
 *     context (wrong Origin/Referer, no SameSite cookies). Running it here — the
 *     page's own fetch — carries everything the SPA sends, so it returns 200.
 *
 * No extension APIs available here — main world only.
 */
export default defineUnlistedScript(() => {
  const origFetch = window.fetch.bind(window);

  window.fetch = async (...args) => {
    const res = await origFetch(...args);
    try {
      const url =
        typeof args[0] === "string" ? args[0] : (args[0] as Request).url;
      if (url?.includes("image.getInfinite")) {
        res
          .clone()
          .json()
          .then((data: unknown) => {
            const items = (data as any)?.result?.data?.json?.items;
            if (Array.isArray(items))
              window.postMessage({ type: MSG_INFINITE_ITEMS, items }, "*");
          })
          .catch(() => {});
      }
    } catch {}
    return res;
  };

  // ── Creator resolution (page-context image.get) ────────────────────────────
  window.addEventListener("message", (e: MessageEvent) => {
    const data = e.data;
    if (
      e.source !== window ||
      data?.type !== MSG_RESOLVE_CREATOR_REQ ||
      typeof data.reqId !== "string" ||
      typeof data.mediaId !== "string"
    )
      return;

    const reqId: string = data.reqId;
    const numericId = parseInt(data.mediaId, 10);
    const reply = (username: string | null) =>
      window.postMessage(
        { type: MSG_RESOLVE_CREATOR_RES, reqId, username },
        "*",
      );

    if (!Number.isFinite(numericId)) {
      reply(null);
      return;
    }

    const input = encodeURIComponent(JSON.stringify({ json: { id: numericId } }));
    origFetch(`/api/trpc/image.get?input=${input}`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: any) => {
        const d = j?.result?.data?.json;
        const username = d?.user?.username ?? d?.user?.name ?? d?.username ?? null;
        reply(username ? String(username) : null);
      })
      .catch(() => reply(null));
  });
});
