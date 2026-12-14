import { kvGet, kvSet, registerKvMigration } from "./kv-db";

const KEY = "ai_phone_image_call_log_v1";
registerKvMigration(KEY);
export const IMAGE_CALL_LOG_CHANGED = "image-call-log-changed";
export type ImageCallStage = "submitted" | "generated" | "received" | "saved" | "download_failed" | "failed" | "unknown";
export const IMAGE_CALL_STAGE: Record<ImageCallStage, string> = {
  submitted: "已提交", generated: "模型已出图", received: "图片已取回", saved: "已保存",
  download_failed: "已出图，下载失败", failed: "生成失败", unknown: "连接中断，上游结果未知",
};

export type ImageCall = {
  id: string; at: string; model: string; source: string; mode: string; stage: ImageCallStage;
  server?: boolean; recoverable?: boolean;
};
export function loadImageCalls(): ImageCall[] {
  try { return JSON.parse(kvGet(KEY) || "[]"); } catch { return []; }
}
function write(items: ImageCall[]) {
  kvSet(KEY, JSON.stringify(items.slice(0, 80)));
  if (typeof window !== "undefined") window.dispatchEvent(new Event(IMAGE_CALL_LOG_CHANGED));
}
export function startImageCall(data: Pick<ImageCall, "model" | "source" | "mode">) {
  const id = globalThis.crypto?.randomUUID?.()
    ?? "local-" + Date.now() + "-" + Math.random().toString(36).slice(2);
  write([{ ...data, id, at: new Date().toISOString(), stage: "submitted" }, ...loadImageCalls()]);
  return id;
}
export function markImageCall(id: string | undefined, patch: Partial<ImageCall>) {
  if (!id) return;
  write(loadImageCalls().map(item => item.id === id ? { ...item, ...patch } : item));
}
export const clearImageCalls = () => write([]);

export async function imageCallServerResult(id: string, download = false) {
  const response = await fetch("/api/image-generation?request=" + encodeURIComponent(id) + (download ? "&result=1" : ""), { cache: "no-store" });
  if (!response.ok) return undefined;
  return await response.json() as { stage: "submitted" | "generated" | "failed" | "unknown"; recoverable?: boolean; b64?: string; mimeType?: string; imageUrl?: string };
}
