const { assert, load } = require("./helpers/component-test-env.cjs");

async function main() {
  const calendar = load("lib/memory-calendar.ts");
  const scope = { characterId: "role", identityId: "user" };
  const day = "2026-12-13";
  const tag = { id: "custom:games", name: "一起打游戏", icon: "🎮", automatic: true, rule: "实际一起开黑", sources: ["chat"] };
  await calendar.updateMemoryCalendar(scope, state => { state.tags.push(tag); });
  assert.match(calendar.calendarWritePrompt(calendar.loadMemoryCalendar(scope), "chat", "开黑了", day), /custom:games/);
  assert.doesNotMatch(calendar.calendarWritePrompt(calendar.loadMemoryCalendar(scope), "facing", "开黑了", day), /custom:games/);
  const input = "昨天我们一起开黑了";
  const action = { action: "record", tag: tag.id, text: "一起开黑", date: "2026-12-12", evidence: "一起开黑了" };
  await calendar.applyCalendarReply(scope, "chat", "msg", input, day, [action]);
  await calendar.applyCalendarReply(scope, "chat", "msg", input, day, [action]);
  assert.equal(calendar.loadMemoryCalendar(scope).records.length, 1);
  assert.equal(calendar.loadMemoryCalendar({ ...scope, characterId: "other" }).records.length, 0);
  const timeline = [
    { id: "msg", sourceApp: "chat", sourceDetail: "direct", authorType: "user", timestamp: day + "T10:00:00", content: input },
    { id: "msg2", sourceApp: "chat", sourceDetail: "direct", authorType: "user", timestamp: day + "T18:00:00", content: "好" },
  ];
  let records = calendar.getCalendarRecords(scope, calendar.loadMemoryCalendar(scope), timeline);
  assert.equal(records.filter(item => item.tags.includes("chat")).length, 1);
  assert.equal(records.find(item => item.tags.includes(tag.id)).date, "2026-12-12");
  assert.doesNotMatch(calendar.recallCalendar(scope, timeline, "我们一起打游戏了吗", new Set(["msg"])), /一起开黑/);
  const planInput = "说好了明天去游乐园";
  await calendar.applyCalendarReply(scope, "chat", "plan-source", planInput, day, [{ action: "plan", text: "去游乐园", date: "2026-12-14", evidence: planInput }]);
  const plan = calendar.loadMemoryCalendar(scope).records.find(item => item.status === "planned");
  const change = "改成后天吧";
  await calendar.applyCalendarReply(scope, "chat", "change", change, day, [{ id: plan.id, action: "reschedule", date: "2026-12-15", evidence: change }]);
  assert.equal(calendar.loadMemoryCalendar(scope).records.find(item => item.id === plan.id).date, "2026-12-15");
  assert.deepEqual(calendar.loadMemoryCalendar(scope).records.find(item => item.id === plan.id).previousPlan, { date: "2026-12-14", status: "planned" });
  const stream = [];
  const put = calendar.calendarStream(value => stream.push(value));
  ["正常回复", "<cale", "ndar_memory>", "{}"].forEach(put);
  assert.equal(stream.join(""), "正常回复");
  await calendar.updateMemoryCalendar(scope, state => state.hidden.push("msg"));
  await calendar.applyCalendarReply(scope, "chat", "msg", input, day, [action]);
  records = calendar.getCalendarRecords(scope, calendar.loadMemoryCalendar(scope), timeline);
  assert.ok(!records.some(item => item.tags.includes(tag.id)));
  console.log("PASS calendar tag scope, deduplication, chat-day markers, rescheduling, and hidden history.");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
