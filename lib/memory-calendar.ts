import { formatIsoDate, getWeekDates, getWeekStartIso } from "./calendar-utils";
import { FACING_MAP_PREFIX, loadFacingAtlas, mapPlacePath } from "./facing-map-storage";
import { kvGet, kvKeysWithPrefix, kvUpdatePersisted, registerDynamicPrefix } from "./kv-db";
import { loadStoryMessages, loadStorySessions } from "./story-storage";
import type { NativeTimelineEntry } from "./short-term-assembler";

export const MEMORY_CALENDAR_PREFIX = "ai_phone_memory_calendar_v1:";
registerDynamicPrefix(MEMORY_CALENDAR_PREFIX);
export const MEMORY_CALENDAR_CHANGED = "memory-calendar-changed";
export const CALENDAR_SOURCES = { chat: "聊天", story: "剧情", facing: "面对面", map: "地图", game: "游戏", moments: "朋友圈", manual: "手动" } as const;
export type CalendarSource = keyof typeof CALENDAR_SOURCES;
export const CALENDAR_TAGS = [
  { id: "chat", name: "聊天", icon: "💬" }, { id: "plan", name: "约定", icon: "📅" },
  { id: "event", name: "记录", icon: "📝" }, { id: "meet", name: "见面", icon: "👥" },
  { id: "trip", name: "出行", icon: "📍" }, { id: "about", name: "关于我", icon: "👤" },
  { id: "intimate", name: "爱爱", icon: "♡" },
];
export const CALENDAR_ICONS = ["📝", "🎮", "🌙", "🍽", "🎬", "🎵", "📍", "📅", "💬", "👥", "👤", "♡"];

export type MemoryCalendarTag = {
  id: string; name: string; icon: string; automatic: boolean; rule: string; sources: CalendarSource[];
};
export type CalendarMemory = {
  id: string; date: string; title: string; tags: string[]; source: CalendarSource; sourceId?: string;
  status: "record" | "planned" | "done" | "cancelled"; important?: boolean; edited?: boolean;
  previousPlan?: { date: string; status: "planned" };
};
export type MemoryCalendarState = {
  view: "month" | "week"; sources: CalendarSource[]; autoPlans: boolean;
  tags: MemoryCalendarTag[]; records: CalendarMemory[]; hidden: string[]; scans: Record<string, string[]>;
};
type Scope = { characterId: string; identityId?: string | null };
const empty = (): MemoryCalendarState => ({
  view: "month", sources: Object.keys(CALENDAR_SOURCES) as CalendarSource[], autoPlans: true,
  tags: [], records: [], hidden: [], scans: {},
});
const key = ({ characterId, identityId }: Scope) => MEMORY_CALENDAR_PREFIX + JSON.stringify([characterId, identityId ?? null]);

function parse(raw: string | null) {
  try { return { ...empty(), ...JSON.parse(raw || "{}") } as MemoryCalendarState; }
  catch { return empty(); }
}

export const loadMemoryCalendar = (scope: Scope) => parse(kvGet(key(scope)));

export async function updateMemoryCalendar(scope: Scope, change: (state: MemoryCalendarState) => void) {
  await kvUpdatePersisted(key(scope), raw => {
    const state = parse(raw);
    change(state);
    return JSON.stringify(state);
  });
  if (typeof window !== "undefined") window.dispatchEvent(new Event(MEMORY_CALENDAR_CHANGED));
}

export function calendarDate(value: string, fallback = "") {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(value + "T12:00:00");
    return !Number.isNaN(+date) && formatIsoDate(date) === value ? value : fallback;
  }
  const date = new Date(value);
  return Number.isNaN(+date) ? fallback : formatIsoDate(date);
}

export function addCalendarDays(date: string, days: number) {
  const next = new Date(date + "T12:00:00");
  next.setDate(next.getDate() + days);
  return formatIsoDate(next);
}

const record = (id: string, date: string, title: string, tags: string[], source: CalendarSource, sourceId?: string): CalendarMemory =>
  ({ id, date, title, tags, source, sourceId, status: "record" });

export function getCalendarRecords(scope: Scope, state: MemoryCalendarState, timeline: NativeTimelineEntry[]) {
  const items = new Map<string, CalendarMemory>();
  const sourceIds = new Set(timeline.map(entry => entry.id));
  const trips = new Set<string>();
  if (state.records.some(item => item.source === "story" && item.sourceId && !sourceIds.has(item.sourceId))) {
    for (const session of loadStorySessions()) {
      if (session.independentStory || !(session.participantIds ?? [session.characterId]).includes(scope.characterId)) continue;
      for (const message of loadStoryMessages(session.id)) sourceIds.add(message.id);
    }
  }
  for (const key of kvKeysWithPrefix(FACING_MAP_PREFIX)) {
    const atlas = loadFacingAtlas(key.slice(FACING_MAP_PREFIX.length));
    if (!atlas) continue;
    for (const visit of atlas.visits ?? []) {
      if (visit.secret || (visit.identityId ?? null) !== (scope.identityId ?? null) || !visit.characterIds.includes(scope.characterId)) continue;
      const date = calendarDate(visit.at);
      if (!date) continue;
      trips.add(visit.meetingId);
      sourceIds.add(visit.id + ":arrival");
      items.set("trip:" + visit.id, record("trip:" + visit.id, date, "一起去了" + mapPlacePath(atlas, visit.placeId), ["event", "meet", "trip"], "map", visit.id + ":arrival"));
    }
  }
  for (const entry of timeline) {
    const date = calendarDate(entry.timestamp);
    if (!date) continue;
    if (entry.sourceApp === "chat" && entry.sourceDetail === "direct" && entry.authorType === "user") {
      const id = "chat:" + date;
      items.set(id, record(id, date, "线上聊过", ["chat"], "chat"));
    } else if (entry.sourceApp === "facing" && !trips.has(entry.sessionId ?? "") && !entry.id.endsWith(":arrival")) {
      const id = "meeting:" + (entry.sessionId ?? entry.id);
      if (!items.has(id)) items.set(id, record(id, date, entry.content.slice(0, 140), ["event", "meet"], "facing", entry.id));
    } else if (entry.sourceApp === "story" && entry.sourceDetail === "story") {
      const id = "story:" + entry.id;
      items.set(id, record(id, date, entry.content.slice(0, 160), ["event"], "story", entry.id));
    }
  }
  const bySourceDate = new Map([...items.values()].filter(item => item.sourceId)
    .map(item => [JSON.stringify([item.sourceId, item.date]), item]));
  for (const event of state.records) {
    if (event.sourceId && !sourceIds.has(event.sourceId) && event.status === "record") continue;
    const source = bySourceDate.get(JSON.stringify([event.sourceId, event.date]));
    if (source && source.id !== event.id) items.delete(source.id);
    items.set(event.id, source ? { ...event, tags: [...new Set([...source.tags, ...event.tags])] } : event);
  }
  const hidden = new Set(state.hidden);
  return [...items.values()].filter(item => !hidden.has(item.id) && (!item.sourceId || !hidden.has(item.sourceId)))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export type CalendarReply = {
  tag?: string; text?: string; date?: string; evidence?: string; sourceId?: string;
  id?: string; action?: "record" | "plan" | "reschedule" | "cancel" | "complete";
};
const TAG = "calendar_memory";

export function splitCalendarReply(text: string): { text: string; actions: CalendarReply[] } {
  const marker = "<" + TAG + ">";
  const i = text.indexOf(marker);
  if (i < 0) return { text, actions: [] };
  const end = text.indexOf("</" + TAG + ">", i);
  try {
    const actions: unknown = JSON.parse(text.slice(i + marker.length, end < 0 ? undefined : end));
    return { text: text.slice(0, i).trimEnd(), actions: Array.isArray(actions) ? actions.slice(0, 12) : [] };
  } catch { return { text: text.slice(0, i).trimEnd(), actions: [] }; }
}

/** Keep the internal suffix out of streaming previews, including split opening tags. */
export function calendarStream(forward: (text: string) => void) {
  const marker = "<" + TAG + ">";
  let pending = "", done = false;
  return (text: string) => {
    if (done) return;
    const next = pending + text;
    const start = next.indexOf(marker);
    if (start >= 0) { forward(next.slice(0, start)); done = true; return; }
    let length = Math.min(marker.length - 1, next.length);
    while (length && !marker.startsWith(next.slice(-length))) length--;
    pending = length ? next.slice(-length) : "";
    forward(length ? next.slice(0, -length) : next);
  };
}

export function calendarRules(state: MemoryCalendarState, source: CalendarSource) {
  return state.tags.filter(tag => tag.automatic && tag.sources.includes(source));
}

const calendarChangesPlan = (text: string) => /改|换|推迟|提前|挪|延期|取消|不去了|不约|作废|完成|说好/.test(text);

export function calendarWritePrompt(state: MemoryCalendarState, source: CalendarSource, input: string, date: string, jsonOutput = false) {
  const rules = calendarRules(state, source).map(({ id, name, rule }) => ({ id, name, rule }));
  if (!input.trim() || (!rules.length && !state.autoPlans)) return "";
  const plans = state.autoPlans && calendarChangesPlan(input) ? state.records.filter(item => item.status === "planned" && item.date >= date
    && !state.hidden.includes(item.id) && (source === "story") === (item.source === "story")).slice(0, 12)
    .map(({ id, date, title }) => ({ id, date, title })) : [];
  return [
    "【记忆日历操作】对话基准日期：" + date + "。仅按用户原话或本轮剧情中明确发生的事实记录，猜测、否定和未确认的提议都跳过。",
    "匹配规则：" + JSON.stringify(rules) + "。只有确实匹配才记录，tag 用规则 id；重要的明确偏好/身份可用 about；剧情中明确发生的见面可用 meet，普通聊天不记。",
    state.autoPlans ? "待完成约定：" + JSON.stringify(plans) + "。明确约定用 plan，改期用 reschedule，取消用 cancel，明确完成用 complete。后三种只能指定列表中能唯一确定的 id，有歧义就先询问。日期必须明确，用 YYYY-MM-DD。" : "本轮只能记录已发生的事件。",
    (jsonOutput ? "仅在有操作时于回复 JSON 顶层附 calendar_memory 数组。" : "仅在有操作时，于正常正文末尾附 <calendar_memory>JSON数组</calendar_memory>。"),
    source === "story" ? "事实证据可引用当前正文原句；约定的证据必须来自用户本轮原话。" : "证据必须来自用户本轮原话。",
    '数组每项为 {"action":"record","tag":"规则id","text":"一句话","date":"YYYY-MM-DD","evidence":"连续原文片段","id":"仅修改约定时的原ID"}。',
  ].join("\n");
}

export async function applyCalendarReply(scope: Scope, source: CalendarSource, sourceId: string, input: string, date: string, actions: unknown, allowHistoricalTag?: string, narrative = "") {
  if (!Array.isArray(actions) || !actions.length || !sourceId || !input.trim()) return;
  await updateMemoryCalendar(scope, state => {
    const allowed = new Set(calendarRules(state, source).map(tag => tag.id));
    if (allowHistoricalTag && state.tags.some(tag => tag.id === allowHistoricalTag && tag.sources.includes(source))) allowed.add(allowHistoricalTag);
    for (const action of actions.slice(0, 12) as CalendarReply[]) {
      if (!action || typeof action.evidence !== "string" || action.evidence.trim().length < 2) continue;
      const evidence = action.evidence.trim();
      if (!input.includes(evidence) && !(source === "story" && action.action === "record" && narrative.includes(evidence))) continue;
      const eventDate = typeof action.date === "string" ? calendarDate(action.date) : "";
      const title = typeof action.text === "string" ? action.text.trim().slice(0, 160) : "";
      if (action.action === "reschedule" || action.action === "cancel" || action.action === "complete") {
        const event = state.records.find(item => item.id === action.id && item.status === "planned" && (source === "story") === (item.source === "story"));
        if (!event || !state.autoPlans || state.hidden.includes(event.id)) continue;
        if (/要不要|也许|可能|如果/.test(evidence)) continue;
        const previousDate = event.date;
        if (action.action === "reschedule" && eventDate >= date && /改|换|推迟|提前|挪|延期/.test(evidence)) event.date = eventDate;
        if (action.action === "cancel" && /取消|不去|不约|作废|不去了/.test(evidence)) event.status = "cancelled";
        if (action.action === "complete" && /完成|玩了|去了|见过|见了|做完|结束/.test(evidence)) event.status = "done";
        if (event.date !== previousDate || event.status !== "planned") event.previousPlan = { date: previousDate, status: "planned" };
        continue;
      }
      if (!title || state.hidden.includes(sourceId)) continue;
      const planned = action.action === "plan" && state.autoPlans && eventDate >= date;
      if (!planned && action.action !== "record") continue;
      const when = planned ? eventDate : eventDate && eventDate <= date ? eventDate : date;
      const tag = planned ? "plan" : action.tag === "about" ? "about" : action.tag;
      if (!tag || (tag === "about" && /经期|月经|生理期/.test(title + evidence)) || (!planned && tag !== "about" && !(tag === "meet" && source === "story") && !allowed.has(tag))) continue;
      const id = "auto:" + source + ":" + sourceId + ":" + tag;
      if (state.hidden.includes(id) || state.records.some(item => item.id === id || (item.date === when && item.title === title && !state.hidden.includes(item.id)))) continue;
      state.records.push({ ...record(id, when, title, planned ? ["plan"] : ["event", tag], source, sourceId), status: planned ? "planned" : "record" });
    }
  });
}

export function recallCalendar(scope: Scope, timeline: NativeTimelineEntry[], query: string, sentIds: Set<string>, afterTimestamp?: string, source?: string) {
  if (!query.trim()) return "";
  const state = loadMemoryCalendar(scope);
  const today = formatIsoDate(new Date());
  const tags = [...CALENDAR_TAGS, ...state.tags].filter(tag => query.includes(tag.name) || (tag.id === "about" && /喜欢|不吃|工作|身份|习惯/.test(query))
    || (tag.id === "meet" && /见过|见面/.test(query)) || (tag.id === "plan" && /约了|约好|安排|周末|改期/.test(query))
    || ("rule" in tag && typeof tag.rule === "string" && /[\u4e00-\u9fa5a-z]{2,}/i.test(tag.rule) && tag.rule.split(/[、，；。\s]+/).some(word => word.length >= 2 && query.includes(word)))).map(tag => tag.id);
  const weekly = /这周|本周|上周|上星期/.test(query) && /聊天|聊过|出行|出去|几次|哪几天/.test(query);
  const named = state.records.some(item => item.title.length >= 2 && query.includes(item.title));
  if (!tags.length && !weekly && !named) return "";
  const records = getCalendarRecords(scope, state, timeline).filter(item => (!afterTimestamp || item.date >= calendarDate(afterTimestamp))
    && (item.status !== "planned" || (source === "story") === (item.source === "story")));
  const lines: string[] = [];
  if (weekly) {
    const week = getWeekDates(getWeekStartIso(new Date()));
    const days = /上周|上星期/.test(query) ? week.map(date => addCalendarDays(date, -7)) : week;
    const chats = records.filter(item => item.tags.includes("chat") && days.includes(item.date));
    const trips = records.filter(item => item.tags.includes("trip") && days.includes(item.date));
    lines.push("线上聊过 " + chats.length + " 天：" + chats.map(item => item.date).join("、"));
    lines.push("出行 " + trips.length + " 次：" + trips.map(item => item.date).join("、"));
  }
  const hits = records.filter(item => item.status !== "cancelled" && !(item.status === "planned" && state.autoPlans && calendarChangesPlan(query)) && ((!item.sourceId || !sentIds.has(item.sourceId) || /第一次|哪天|几号|最早/.test(query))
    || item.status === "planned") && (item.tags.some(tag => tags.includes(tag)) || (item.title.length >= 2 && query.includes(item.title))));
  if (/第一次|最早/.test(query)) hits.sort((a, b) => a.date.localeCompare(b.date));
  else hits.sort((a, b) => Number(b.status === "planned" && b.date >= today) - Number(a.status === "planned" && a.date >= today) || b.date.localeCompare(a.date));
  for (const item of hits.slice(0, 6)) {
    const alreadySent = item.sourceId && sentIds.has(item.sourceId);
    lines.push(item.date + (item.status === "planned" ? "（已约定）" : "") + " " +
      (alreadySent ? "（对应上文已有的事件）" : item.title.slice(0, 100)));
  }
  return lines.join("\n");
}
