import { onMessage, sendMessage } from "webext-bridge/background";
import type { DownloadRequestMessage } from "@/types";
import { parseInfiniteResponse } from "@/utils/creator-cache";
import { buildDownloadPath } from "@/utils/filename-utils";
import { logger } from "@/utils/logger";
import { folderDestination, filenamePattern } from "@/utils/storage";

export default defineBackground(() => {
  // ── Icon click: open sidebar ──────────────────────────────────────────────

  const handleIconClick = async (tab: Browser.tabs.Tab) => {
    try {
      if (browser.sidePanel?.open) {
        // Chrome MV3
        await browser.sidePanel.open({ tabId: tab.id, windowId: tab.windowId });
      } else if ((browser as any).sidebarAction?.toggle) {
        // Firefox MV2
        await (browser as any).sidebarAction.toggle();
      }
    } catch (err) {
      console.error("[civitai-dl] Failed to open sidebar:", err);
    }
  };

  if (import.meta.env.MANIFEST_VERSION === 2) {
    (browser as any).browserAction.onClicked.addListener(handleIconClick);
  } else {
    browser.action.onClicked.addListener(handleIconClick);
  }

  // ── Download handler ──────────────────────────────────────────────────────

  onMessage("DOWNLOAD_REQUEST", async ({ data }) => {
    const { url, mediaId, creator, type } =
      data as unknown as DownloadRequestMessage;

    try {
      const [folderPattern, filePattern] = await Promise.all([
        folderDestination.getValue(),
        filenamePattern.getValue(),
      ]);

      const filename = buildDownloadPath({
        folderPattern,
        filenamePattern: filePattern,
        url,
        type,
        creator,
        mediaId,
      });

      await browser.downloads.download({
        url,
        filename,
        saveAs: false,
      });
      return { success: true };
    } catch (err) {
      console.error("[civitai-dl] Download failed:", err);
      return { success: false, message: (err as Error).message };
    }
  });

  // ── Creator resolution ────────────────────────────────────────────────────
  // Runs here (not the content script) so the image.get request carries the
  // extension's host permissions + credentials. Content-script fetches on
  // civitai.red were coming back without a usable creator, which is why the
  // filename fell back to "unknown".
  onMessage("RESOLVE_CREATOR", async ({ data }) => {
    const { mediaId, origin } = data as unknown as {
      mediaId: string;
      origin: string;
    };

    const numericId = parseInt(mediaId, 10);
    if (!Number.isFinite(numericId)) return { username: null };

    // Only allow the known CivitAI origins — never fetch an arbitrary origin.
    let base: string;
    try {
      const host = new URL(origin).hostname;
      if (!/(^|\.)civitai\.(com|red)$/.test(host)) return { username: null };
      base = new URL(origin).origin;
    } catch {
      return { username: null };
    }

    try {
      const input = encodeURIComponent(
        JSON.stringify({ json: { id: numericId } }),
      );
      const res = await fetch(`${base}/api/trpc/image.get?input=${input}`, {
        credentials: "include",
        headers: { "content-type": "application/json" },
      });
      if (!res.ok) {
        logger.warn(`RESOLVE_CREATOR: image.get ${numericId} → ${res.status}`);
        return { username: null };
      }
      const json = await res.json();
      const d = json?.result?.data?.json;
      const username = d?.user?.username ?? d?.user?.name ?? d?.username ?? null;
      return { username: username ? String(username) : null };
    } catch (err) {
      logger.warn("RESOLVE_CREATOR: fetch failed", err);
      return { username: null };
    }
  });

  // filterResponseData is Firefox-only; skip entirely in Chrome MV3
  if (typeof browser.webRequest?.filterResponseData === "function") {
    browser.webRequest.onBeforeRequest.addListener(
      (details) => {
        const filter = browser.webRequest.filterResponseData(details.requestId);
        const chunks: Uint8Array[] = [];

        filter.ondata = (event) => {
          chunks.push(new Uint8Array(event.data));
          filter.write(event.data);
        };

        filter.onstop = () => {
          try {
            const totalLength = chunks.reduce((n, c) => n + c.length, 0);
            const combined = new Uint8Array(totalLength);
            let offset = 0;
            for (const chunk of chunks) {
              combined.set(chunk, offset);
              offset += chunk.length;
            }

            const items = parseInfiniteResponse(
              JSON.parse(new TextDecoder().decode(combined)),
            );

            if (items.length > 0 && details.tabId >= 0) {
              sendMessage(
                "CACHE_INFINITE_ITEMS",
                { items },
                `content-script@${details.tabId}`,
              ).catch(() => {});
              logger.log(
                `Cached ${items.length} creator entries from getInfinite (tab ${details.tabId})`,
              );
            }
          } catch {
            // Malformed or non-JSON response — pass through without caching
          }

          filter.close();
        };

        return {};
      },
      {
        urls: [
          "https://civitai.red/api/trpc/image.getInfinite*",
          "https://civitai.com/api/trpc/image.getInfinite*",
        ],
        types: ["xmlhttprequest"],
      },
      ["blocking"],
    );
  }
});
