"use client";

import { loadPersonalNoteRemember, savePersonalNoteRemember } from "@/lib/personal-note-timer-settings";
import { useEffect, useId, useRef, useState } from "react";
import { BookOpenText, ChevronLeft, Eye, Send, Settings2, X } from "lucide-react";
import { formatIsoDate } from "@/lib/calendar-utils";
import { ChatFallbackAvatar } from "@/components/chat/chat-fallback-avatar";
import { loadCharacters } from "@/lib/character-storage";
import { resolveChatCharacterAvatar } from "@/lib/chat-storage";
import { loadPersonalNotes, type PersonalNote, type PersonalNoteKind } from "@/lib/personal-notes-storage";
import {
  NOTE_PEEK_PREMISES, createNoteReactionId, deletePersonalNoteReaction, hasNoteReactionMemory,
  personalNoteMemoryExcerpt, generatePersonalNoteReaction, loadPersonalNoteContacts,
  loadPersonalNoteReactions, PERSONAL_NOTE_REACTIONS_EVENT, personalNoteTitle, savePersonalNoteReaction, sharePersonalNotes, type NoteReaction, type NotePeekMode,
} from "@/lib/personal-note-reactions";

import { loadPersonalNotePeekPreferences } from "@/lib/personal-note-peek-preferences";
import { NotePeekSettings, useNoteReactionPaperFont } from "./note-peek-settings";

type Mode = "peek" | "share";
export type NoteAction = { mode: Mode; selectedId?: string; kind: PersonalNoteKind };

type ReactionPresentation = Pick<NoteReaction, "characterName" | "notes" | "premise" | "text"> & {
  createdAt?: string; stopped?: boolean; mode?: NotePeekMode;
};

function ReactionPaper({ entry, running = false }: { entry: ReactionPresentation; running?: boolean }) {
  const font = useNoteReactionPaperFont();
  const scroller = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    const node = scroller.current;
    if (running && node && follow.current) node.scrollTop = node.scrollHeight;
  }, [entry.text, running]);
  return (
    <>
      <div className="note-reaction-heading">
        <span className="note-reaction-eye" aria-hidden="true"><Eye size={21} strokeWidth={1.6} /></span>
        <div>
          <h2>{entry.characterName}的心声</h2>
          {entry.createdAt && <time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })}</time>}
        </div>
      </div>
      <div className="note-reaction-context">
        <p>{entry.mode && <strong>{entry.mode === "online" ? "线上查看" : "线下翻看"} · </strong>}{entry.premise}</p>
        <details>
          <summary>{`看了 ${entry.notes.length} 条手记`}</summary>
          <ul>{entry.notes.map(note => <li key={note.id}><time dateTime={note.date}>{note.date}</time> {note.title}</li>)}</ul>
        </details>
      </div>
      <div ref={scroller} className="note-reaction-writing" style={font} tabIndex={0} aria-label="心声正文" onScroll={event => {
        const node = event.currentTarget;
        follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 32;
      }}>
        {entry.text ? <p>{entry.text}</p> : <p className="note-reaction-soft">正在翻看手记…</p>}
        {running && <span className="note-reaction-caret" aria-hidden="true" />}
        {entry.stopped && <small>已停止生成</small>}
      </div>
    </>
  );
}

function NoteSelection({ notes, kind, selected, onSelect }: {
  notes: PersonalNote[]; kind: PersonalNoteKind;
  selected: Set<string>; onSelect: (ids: string[]) => void;
}) {
  const [tab, setTab] = useState(kind);
  const visible = notes.filter(note => note.kind === tab);
  const dates = new Map<string, PersonalNote[]>();
  if (tab === "diary") {
    for (const note of visible) {
      const group = dates.get(note.date) ?? [];
      group.push(note);
      dates.set(note.date, group);
    }
  }
  const row = (note: PersonalNote) => (
    <label key={note.id} className="note-action-check">
      <input type="checkbox" checked={selected.has(note.id)} onChange={() => onSelect([note.id])} />
      <span>{personalNoteTitle(note)}</span>
      {tab === "memo" && <time dateTime={note.date}>{note.date}</time>}
    </label>
  );
  return (
    <fieldset className="note-action-selection">
      <legend>选择手记</legend>
      <div className="note-action-tabs">
        <button type="button" aria-pressed={tab === "diary"} onClick={() => setTab("diary")}>按日记日期</button>
        <button type="button" aria-pressed={tab === "memo"} onClick={() => setTab("memo")}>备忘录</button>
      </div>
      <div className="note-action-notes">
        {!visible.length && <p className="note-reaction-soft">这里还没有手记</p>}
        {tab === "memo" ? visible.map(row) : [...dates].map(([date, group]) => (
          <div key={date}>
            <label className="note-action-check note-action-date">
              <input type="checkbox" checked={group.every(note => selected.has(note.id))}
                ref={node => {
                  if (node) node.indeterminate = group.some(note => selected.has(note.id)) && !group.every(note => selected.has(note.id));
                }}
                onChange={() => onSelect(group.map(note => note.id))} />
              <time dateTime={date}>{date}</time>
            </label>
            {group.length > 1 ? <div className="note-action-date-items">{group.map(row)}</div>
              : <span className="note-action-date-title">{personalNoteTitle(group[0])}</span>}
          </div>
        ))}
      </div>
    </fieldset>
  );
}

export function PersonalNoteActionDialog({ action, identityId, onClose, onNotice }: {
  action: NoteAction; identityId: string | null; onClose: () => void; onNotice?: (notice: string) => void;
}) {
  const titleId = useId();
  const closeButton = useRef<HTMLButtonElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController | null>(null);
  const locked = useRef(false);
  const liveText = useRef("");
  const [selection, setSelection] = useState(() => new Set(action.selectedId ? [action.selectedId] : []));
  const [characterIds, setCharacterIds] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [premiseInput, setPremise] = useState("");
  const [mode, setMode] = useState<NotePeekMode>(() => loadPersonalNotePeekPreferences().mode);
  const [remember, setRemember] = useState(loadPersonalNoteRemember);
  const [stage, setStage] = useState<"select" | "running" | "result">("select");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<ReactionPresentation | null>(null);
  const [pendingSave, setPendingSave] = useState<(NoteReaction & { memoryExcerpt?: string }) | null>(null);
  const [error, setError] = useState("");
  const isPeek = action.mode === "peek";
  const [catalog] = useState(() => {
    try {
      const notes = [...loadPersonalNotes(identityId, "diary"), ...loadPersonalNotes(identityId, "memo")];
      const characters = isPeek ? loadCharacters().map(character => ({
        id: character.id, name: character.name, originalName: character.name, avatar: resolveChatCharacterAvatar(character),
      })) : loadPersonalNoteContacts(identityId);
      return { notes, characters, error: "" };
    } catch (reason) {
      return { notes: [], characters: [], error: reason instanceof Error ? reason.message : "读取手记失败。" };
    }
  });
  const { notes, characters } = catalog;
  const recipient = characters.find(character => character.id === characterIds[0]);
  const shownCharacters = characters.filter(character => `${character.name} ${character.originalName}`.toLowerCase().includes(query.trim().toLowerCase()));

  useEffect(() => {
    const previous = document.activeElement;
    closeButton.current?.focus({ preventScroll: true });
    const node = overlay.current;
    const shell = node?.parentElement;
    const viewport = window.visualViewport;
    const fitViewport = () => {
      if (!node || !shell || !viewport) return;
      const rect = shell.getBoundingClientRect();
      const scale = rect.height / (shell.offsetHeight || 1) || 1;
      node.style.top = `${Math.max(0, (viewport.offsetTop - rect.top) / scale)}px`;
      node.style.bottom = `${Math.max(0, (rect.bottom - viewport.offsetTop - viewport.height) / scale)}px`;
    };
    fitViewport();
    viewport?.addEventListener("resize", fitViewport);
    viewport?.addEventListener("scroll", fitViewport);
    return () => {
      controller.current?.abort();
      viewport?.removeEventListener("resize", fitViewport);
      viewport?.removeEventListener("scroll", fitViewport);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  const close = () => { if (!locked.current && !pendingSave) onClose(); };
  const toggleSelection = (ids: string[]) => setSelection(previous => {
    const next = new Set(previous);
    if (ids.every(id => next.has(id))) ids.forEach(id => next.delete(id));
    else ids.forEach(id => next.add(id));
    return next;
  });

  const persist = async (entry: NoteReaction & { memoryExcerpt?: string }) => {
    setResult(entry);
    setPendingSave(entry);
    await savePersonalNoteReaction(entry, remember);
    setPendingSave(null);
  };

  const start = async () => {
    if (!recipient || !selection.size || locked.current) return;
    const ids = [...selection];
    locked.current = true;
    setError("");
    if (!isPeek) {
      setSending(true);
      try {
        const name = await sharePersonalNotes(identityId, ids, recipient.id);
        onNotice?.(`已发给 ${name}`);
        onClose();
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "发送失败，请重试。");
      } finally {
        setSending(false);
        locked.current = false;
      }
      return;
    }

    const run = new AbortController();
    controller.current = run;
    liveText.current = "";
    const selectedNotes = notes.filter(note => selection.has(note.id));
    const failures: string[] = [];
    const failedIds = new Set<string>();
    setStage("running");
    try {
      for (const characterId of characterIds) {
        if (run.signal.aborted) break;
        const character = characters.find(item => item.id === characterId);
        if (!character) continue;
        liveText.current = "";
        const entry = {
          characterName: character.name,
          notes: selectedNotes.map(note => ({ id: note.id, kind: note.kind, title: personalNoteTitle(note), date: note.date })),
          premise: premiseInput.trim() || NOTE_PEEK_PREMISES[mode], text: "", mode,
        };
        setResult(entry);
        let reaction: (NoteReaction & { memoryExcerpt?: string }) | undefined;
        try {
          reaction = await generatePersonalNoteReaction(identityId, ids, character.id, entry.premise, run.signal, text => {
            if (run.signal.aborted) return;
            liveText.current = text;
            setResult(previous => previous ? { ...previous, text } : previous);
          }, undefined, mode);
        } catch (reason) {
          if (run.signal.aborted && liveText.current) {
            reaction = {
              ...entry, id: createNoteReactionId(), characterId: character.id, identityId,
              createdAt: new Date().toISOString(), text: liveText.current, stopped: true, trigger: "manual",
              memoryExcerpt: personalNoteMemoryExcerpt(selectedNotes),
            };
          } else if (!run.signal.aborted) {
            failedIds.add(character.id);
            failures.push(`${character.name}：${reason instanceof Error ? reason.message : "生成失败"}`);
          }
        }
        if (reaction) await persist(reaction);
      }
      if (failures.length) setError(failures.join("；"));
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "保存失败，请重试。";
      setError([...failures, message].join("；"));
    } finally {
      if (failedIds.size) setCharacterIds(previous => previous.filter(id => failedIds.has(id)));
      setStage("result");
      controller.current = null;
      locked.current = false;
    }
  };

  const retrySave = async () => {
    if (!pendingSave || locked.current) return;
    locked.current = true;
    setSending(true);
    try {
      await persist(pendingSave);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "保存失败，请重试。");
    } finally {
      locked.current = false;
      setSending(false);
    }
  };

  return (
    <div ref={overlay} className="nw-modal-backdrop note-action-overlay" onClick={close}>
      <section className={`note-action-dialog ${stage !== "select" ? "note-reaction-paper" : ""}`}
        role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={event => event.stopPropagation()}
        onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); close(); } }}>
        <header className="note-action-header">
          <h2 id={titleId}>{stage !== "select" ? "偷看观后感" : isPeek ? "让角色偷看" : "发给角色"}</h2>
          <button ref={closeButton} type="button" className="diary-icon-btn" aria-label="关闭" onClick={close}
            disabled={stage === "running" || sending || Boolean(pendingSave)}><X size={19} /></button>
        </header>
        {stage === "select" ? (
          <div className="note-action-body">
            {!catalog.error && <NoteSelection notes={notes} kind={action.kind} selected={selection} onSelect={toggleSelection} />}
            <label className="note-action-field">选择角色
              <input type="search" placeholder="搜索角色" value={query} onChange={event => setQuery(event.target.value)} />
            </label>
            <div className="note-action-characters">
              {shownCharacters.map(character => <button type="button" key={character.id}
                aria-pressed={characterIds.includes(character.id)} onClick={() => setCharacterIds(previous =>
                  !isPeek ? [character.id] : previous.includes(character.id) ? previous.filter(id => id !== character.id) : [...previous, character.id]
                )}>
                <span className="chat-contact-avatar">{character.avatar ? <img src={character.avatar} alt="" /> : <ChatFallbackAvatar />}</span>
                <span>{character.name}{isPeek && characterIds.includes(character.id) ? ` · ${characterIds.indexOf(character.id) + 1}` : ""}</span>
              </button>)}
              {shownCharacters.length === 0 && <p className="note-reaction-soft">{characters.length ? "没有匹配的角色" : "暂无可选角色"}</p>}
            </div>
            {isPeek && <>
              <label className="note-action-field">偷看方式
                <select value={mode} onChange={event => setMode(event.target.value === "online" ? "online" : "offline")}>
                  <option value="online">线上查看</option><option value="offline">线下翻看</option>
                </select>
              </label>
              <label className="note-action-field">偷看的情境
                <textarea maxLength={240} rows={2} placeholder={NOTE_PEEK_PREMISES[mode]}
                  value={premiseInput} onChange={event => setPremise(event.target.value)} />
              </label>
              <label className="note-action-check note-action-remember">
                <input type="checkbox" checked={remember} onChange={event => {
                  const next = event.target.checked;
                  setRemember(next);
                  void savePersonalNoteRemember(next).catch(() => setError("无法保存短期记忆偏好。"));
                }} /> 记入角色的短期记忆
              </label>
            </>}
          </div>
        ) : result && <ReactionPaper entry={result} running={stage === "running"} />}
        {(error || catalog.error) && <p className="note-action-error" role="alert">{error || catalog.error}</p>}
        <footer className="note-action-footer">
          {stage === "select" ? <>
            <span>已选 {selection.size} 条{isPeek ? ` · ${characterIds.length} 位角色` : ""}</span>
            <button type="button" className="diary-entry-confirm-btn" disabled={!recipient || !selection.size || sending} onClick={() => void start()}>
              {isPeek ? <Eye size={16} /> : <Send size={16} />}
              {sending ? "发送中…" : isPeek ? "生成心声" : "发送到私聊"}
            </button>
          </> : stage === "running" ? <>
            <span role="status">{pendingSave ? "正在保存" : "正在生成心声"}</span>
            <button type="button" className="diary-entry-confirm-btn" disabled={Boolean(pendingSave)} onClick={() => controller.current?.abort()}>停止</button>
          </> : <>
            {error && !pendingSave && <button type="button" className="note-action-back" onClick={() => { setStage("select"); setError(""); }}>返回选择</button>}
            {pendingSave ? <button type="button" className="diary-entry-confirm-btn" disabled={sending} onClick={() => void retrySave()}>重试保存</button>
              : <button type="button" className="diary-entry-confirm-btn" onClick={close}>关闭</button>}
          </>}
        </footer>
      </section>
    </div>
  );
}

export function PersonalNoteReactionHistory({ identityId, onBack }: { identityId: string | null; onBack: () => void }) {
  const [active, setActive] = useState<NoteReaction | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [characterFilter, setCharacterFilter] = useState("");
  const [dateFilter, setDateFilter] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  function closeRecord() {
    if (deleting) return;
    setActive(null);
    setConfirmDelete(false);
    setDeleteError("");
  }

  async function removeRecord() {
    if (!active || deleting) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await deletePersonalNoteReaction(active, identityId);
      setActive(null);
      setConfirmDelete(false);
    } catch (cause) { setDeleteError(cause instanceof Error ? cause.message : "删除失败，请重试。"); }
    finally { setDeleting(false); }
  }

  let items: NoteReaction[] = [];
  let error = "";
  const [, refresh] = useState(0);
  useEffect(() => {
    const onUpdate = () => refresh(previous => previous + 1);
    window.addEventListener(PERSONAL_NOTE_REACTIONS_EVENT, onUpdate);
    return () => window.removeEventListener(PERSONAL_NOTE_REACTIONS_EVENT, onUpdate);
  }, []);
  try { items = loadPersonalNoteReactions(identityId); }
  catch (reason) { error = reason instanceof Error ? reason.message : "读取失败，请重试。"; }
  const roleOptions = new Map(items.map(item => [item.characterId, item.characterName]));
  const dateKey = (item: NoteReaction) => {
    const date = new Date(item.createdAt);
    return Number.isNaN(date.getTime()) ? "日期不详" : formatIsoDate(date);
  };
  const groups = new Map<string, NoteReaction[]>();
  for (const item of items) {
    const date = dateKey(item);
    if ((characterFilter && item.characterId !== characterFilter) || (dateFilter && date !== dateFilter)) continue;
    const group = groups.get(date) ?? [];
    group.push(item);
    groups.set(date, group);
  }
  return (
    <section className="diary-app diary-entry-app note-reaction-history">
      <header className="diary-app-header" inert={Boolean(active || settingsOpen)}>
        <button type="button" className="diary-icon-btn" onClick={onBack} aria-label="返回"><ChevronLeft size={20} /></button>
        <div><h1>他的偷看观后感</h1></div>
        <button type="button" className="diary-icon-btn" aria-label="观后感设置" onClick={() => setSettingsOpen(true)}><Settings2 size={19}/></button>
      </header>
      <main className="diary-entry-main" inert={Boolean(active || settingsOpen)}>
        {!!items.length && <div className="note-reaction-history-filters">
          <label>角色<select value={characterFilter} onChange={event => setCharacterFilter(event.target.value)}>
            <option value="">全部角色</option>
            {[...roleOptions].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select></label>
          <label>日期<input aria-label="筛选偷看日期" type="date" value={dateFilter} onChange={event => setDateFilter(event.target.value)} /></label>
          {(characterFilter || dateFilter) && <button type="button" onClick={() => { setCharacterFilter(""); setDateFilter(""); }}>清空筛选</button>}
        </div>}
        {error ? <p className="note-action-error" role="alert">{error}</p> : groups.size
          ? [...groups].map(([date, entries]) => <section className="note-reaction-date-group" key={date}>
            <h2>{date === "日期不详" ? date : new Date(`${date}T12:00:00`).toLocaleDateString("zh-CN")}</h2>
            <div className="diary-entry-list">
            {entries.map(entry => <button type="button" className="diary-entry-card" key={entry.id} onClick={() => setActive(entry)}>
              <strong>{entry.characterName}</strong>
              <span className="diary-entry-card-text">{entry.text.slice(0, 95)}</span>
              <span className="diary-entry-card-meta">
                <span>{[entry.mode === "online" ? "线上" : entry.mode === "offline" ? "线下" : "", entry.trigger === "automatic" ? "主动" : "", `${entry.notes.length} 条手记`].filter(Boolean).join(" · ")}</span>
                <time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleDateString("zh-CN")}</time>
              </span>
            </button>)}
          </div></section>) : <div className="diary-entry-empty"><BookOpenText size={32} strokeWidth={1.5} /><h2>{items.length ? "没有符合筛选条件的记录" : "还没有偷看观后感"}</h2></div>}
      </main>
      {settingsOpen && <NotePeekSettings onClose={() => setSettingsOpen(false)}/>}
      {active && <div className="nw-modal-backdrop note-action-overlay" onClick={closeRecord}>
        <section className="note-action-dialog note-reaction-paper" role="dialog" aria-modal="true" aria-label="偷看观后感"
          onClick={event => event.stopPropagation()} onKeyDown={event => { if (event.key === "Escape") closeRecord(); }}>
          <header className="note-action-header"><h2>偷看观后感</h2>
            <button type="button" className="diary-icon-btn" aria-label="关闭" autoFocus disabled={deleting} onClick={closeRecord}><X size={19} /></button>
          </header>
          <ReactionPaper entry={active} />
          {confirmDelete && <p className="note-action-error">删除这条观后感及其关联的角色记忆？日记原文会保留。</p>}
          {deleteError && <p role="alert" className="note-action-error">{deleteError}</p>}
          <footer className="note-action-footer">
            {confirmDelete ? <>
              <button type="button" className="note-action-back" disabled={deleting} onClick={() => setConfirmDelete(false)}>取消</button>
              <button type="button" className="diary-entry-confirm-btn" disabled={deleting}
                onClick={() => void removeRecord()}>{deleting ? "删除中…" : "确认删除记录与记忆"}</button>
            </> : <>
              <span>{hasNoteReactionMemory(active) ? "已记入角色短期记忆" : "未计入角色短期记忆"}</span>
              <button type="button" className="note-action-back" onClick={() => setConfirmDelete(true)}>删除记录</button>
            </>}
          </footer>
        </section>
      </div>}
    </section>
  );
}
