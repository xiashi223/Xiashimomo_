"use client";

import {FACING_DIALOGUE_NOTATIONS,FACING_REPLY_FORMATS,facingSegmentText,facingVisibleSegments} from "@/lib/facing-reply-format";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, History, Images, Map as MapIcon, Plus, Settings2, UserRound, X } from "lucide-react";
import { enterFacingMapPlace, facingDestinationGroups, facingSceneChoiceId } from "@/lib/facing-map-entry";
import { FacingMapApp } from "./facing-map-app";
import { FacingMapSettings } from "./facing-map-panels";
import { loadFacingAtlas, type FacingAtlas, type MapTrip } from "@/lib/facing-map-storage";
import {bigMapPlace} from "@/lib/facing-place-life";
import {resolveFacingLocation,bindFacingLocation,facingMeetingLocationCandidates} from "@/lib/facing-location";
import {FacingAmbience,type FacingAmbienceControl} from "./facing-ambience";
import { loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import { createFacingMeeting, deleteFacingAssets, loadFacingUsableAssets, changeFacingScene, FACING_SHARED_CHARACTER_ID, FACING_DEFAULT_APPEARANCE, FACING_DEFAULT_SCENE, FACING_REPLY_LENGTHS, FACING_VISUAL_INTERVAL, facingAssetLocation, facingParticipantIds, facingId, facingMeetingPosition, facingScenePosition, groupFacingScenes, loadFacingAssets, loadFacingMeeting, loadFacingMeetings, loadFacingSettings, resolveFacingScene, saveFacingMeetingStart, saveFacingSettings,
  facingCgDisplayRounds, facingGroupSettingsKey, loadFacingAssets as loadCgAssets, type FacingAsset, type FacingCharacterSettings, type FacingMeeting, type FacingSettingsTarget } from "@/lib/facing-storage";
import { continueFacingInStory } from "@/lib/story-storage";
import { loadUserIdentities, resolveUserIdentity } from "@/lib/settings-storage";
import { facingEffectiveSettings, saveFacingTargetSettings, saveFacingGroup, deleteFacingGroup, saveFacingPreset, applyFacingPreset, saveFacingParticipants } from "@/lib/facing-storage";
import { unlockAudioPlayback } from "@/lib/tts-service";
import "@/styles/facing-life.css";
import { FacingCgEditor } from "./facing-cg-editor";
import { FacingTargetPicker } from "./facing-target-picker";
import { FacingRecords } from "./facing-records";
import { captureOpeningRecentMemory } from "@/lib/opening-recent-memory";
import { FacingVoiceBinding } from "./facing-voice-binding";
import { FacingProducts } from "./facing-life-panels";
import { FacingAssets } from "./facing-assets";
import { FacingRoom } from "./facing-room";
import { FacingStage } from "./facing-stage";
import { ShownImage } from "@/components/ui/shown-image";
import { deleteMediaRef } from "@/lib/media-cache-storage";
import { setFacingCustomCg } from "@/lib/facing-storage";
import { getThemeAssetDataUrl } from "@/lib/theme-storage";
import { useFacingSceneGeneration } from "./use-facing-scene-generation";
import { useFacingViewportInset } from "./use-facing-viewport-inset";

type Page = "home" | "room" | "settings" | "assets" | "records" | "record" | "map" | "map-settings" | "products" | "shared-assets";
type Sheet = "characters" | "new" | null;

function Header({ title, onBack, children }: { title: string; onBack: () => void; children?: ReactNode }) {
  return <header className="facing-header">
    <button type="button" className="facing-back" onClick={onBack} aria-label="返回"><ChevronLeft size={22} /></button>
    <h1>{title}</h1>{children}
  </header>;
}

function FacingSheet({ title, children, close, center = true }: { title: string; children: ReactNode; close: () => void; center?: boolean }) {
  return <div className={`facing-overlay${center ? " facing-overlay-center" : ""}`} onClick={close}>
    <section className="facing-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={event => event.stopPropagation()}>
      <header><h2>{title}</h2><button type="button" className="facing-icon" onClick={close} aria-label="关闭"><X size={18} /></button></header>
      {children}
    </section>
  </div>;
}

function MeetingTranscript({ record, character, onBack, onContinue }: {
  record: FacingMeeting; character: Character; onBack: () => void; onContinue: () => void;
}) {
  return <>
    <Header title="记录详情" onBack={onBack} />
    <main className="facing-scroll">
      <h2 className="facing-record-title">{record.title || facingMeetingPosition(record).sceneName}</h2>
      <div className="facing-record-meta">{character.name} · {record.type === "independent" ? "独立见面" : "普通见面"} · {new Date(record.updatedAt).toLocaleString("zh-CN")}</div>
      <ol className="facing-turns">
        {record.turns.map(turn => <li key={turn.id} data-role={turn.role}>
          <small>{turn.role === "assistant" ? turn.speakerName ?? character.name : "你"} · {turn.sceneName}{turn.kind === "voice" ? " · 语音转写" : ""}</small>
          {turn.imageRef && <ShownImage mediaRef={turn.imageRef} className="facing-message-photo" />}
          {!!turn.touches?.length && <p className="facing-action">{turn.touches.map(part => `（触碰了${part}）`).join(" ")}</p>}
          {facingVisibleSegments(turn).map((part,index)=><p key={index} className={part.type==="action"?"facing-action":undefined}>{turn.kind==="touch"&&part.type==="dialogue"?`触碰了${part.text}`:facingSegmentText(part,turn.role==="assistant"?turn.dialogueNotation:undefined)}</p>)}
          {turn.reactionName && <em>{turn.reactionName}</em>}
        </li>)}
      </ol>
    </main>
    <footer className="facing-record-footer">
      <button type="button" className="facing-primary" onClick={onContinue}>继续见面</button>
    </footer>
  </>;
}

export function FacingApp({ onClose, initialMeetingId, onLaunchConsumed }: { onClose: () => void; initialMeetingId?:string|null; onLaunchConsumed?:()=>void }) {
  const [characters] = useState(loadCharacters);
  const [preferences, setPreferences] = useState(loadFacingSettings);
  const character = characters.find(item => item.id === preferences.characterId);
  const participantIds = [...new Set([preferences.characterId, ...(preferences.participantIds ?? [])])].filter((id): id is string => !!id && characters.some(item => item.id === id));
  const [settingsTab, setSettingsTab] = useState<"common" | "character">("common");
  const [settingsTarget, setSettingsTarget] = useState<FacingSettingsTarget>();
  const [settingsOwnerId, setSettingsOwnerId] = useState<string>();
  const [presetName, setPresetName] = useState("");
  const [presetId, setPresetId] = useState("");
  const [presetRevision, setPresetRevision] = useState(0);
  const castNames = participantIds.map(id => characters.find(item => item.id === id)!.name).join("、");
  const [page, setPage] = useState<Page>("home");
  const [mapOrigin, setMapOrigin] = useState<"home" | "room">("home");
  const [mapSettingsOrigin, setMapSettingsOrigin] = useState<"map" | "settings">("settings");
  const appRef = useRef<HTMLDivElement>(null);
  const pageInset = useFacingViewportInset(appRef, page !== "room" && page !== "home");
  const [sheet, setSheet] = useState<Sheet>(() => !character && characters.length ? "characters" : null);
  const [settingOrigin, setSettingOrigin] = useState<"home" | "room">("home");
  const [assetOrigin, setAssetOrigin] = useState<"settings" | "home" | "room">("settings");
  const [assetEditId,setAssetEditId]=useState<string>();
  const [assetOwnerId,setAssetOwnerId]=useState<string>();
  const [recordRevision,setRecordRevision]=useState(0);
  const [meeting, setMeeting] = useState<FacingMeeting>();
  useEffect(()=>{
    if(page!=="room"||!meeting)return;
    const location=resolveFacingLocation(meeting);
    const next=location?{atlasId:location.atlas.id,placeId:location.place.id}:undefined;
    setAudioLocation(old=>old?.atlasId===next?.atlasId&&old?.placeId===next?.placeId?old:next);
    if(location&&(meeting.mapContext?.atlasId!==location.atlas.id||meeting.mapContext?.placeId!==location.place.id))void bindFacingLocation(meeting,next).then(saved=>setMeeting(current=>current?.id===saved.id?saved:current)).catch(()=>setError("地点关联保存失败。"));
  },[page,meeting?.id,meeting?.scene?.sceneName,meeting?.scene?.sceneId]);
  const roomDrafts=useRef(new Map<string,{text:string;photo?:File}>());
  const [ambience,setAmbience]=useState<FacingAmbienceControl>();
  const [audioLocation,setAudioLocation]=useState<{atlasId:string;placeId:string}>();
  const audioAtlas=useMemo(()=>audioLocation?loadFacingAtlas(audioLocation.atlasId):undefined,[audioLocation,page]);
  const audioPlace=audioAtlas?bigMapPlace(audioAtlas,audioLocation?.placeId):undefined;
  useEffect(()=>{if(page==="home"||page==="records"||page==="record")setAudioLocation(undefined);},[page]);
  const [draftMeeting, setDraftMeeting] = useState<FacingMeeting>();
  const [openingScene, setOpeningScene] = useState(FACING_DEFAULT_SCENE);
  const [starting, setStarting] = useState(false);
  const [record, setRecord] = useState<FacingMeeting>();
  const [draftTitle,setDraftTitle]=useState("");
  const [openingMemory,setOpeningMemory]=useState(false);
  const startingRef=useRef(false);
  const [error, setError] = useState("");
  const [retryCg,setRetryCg]=useState(false);
  const [cgPicker,setCgPicker]=useState(false);
  const [savingReference, setSavingReference] = useState(false);
  const [assets, setAssets] = useState(() => character ? loadFacingUsableAssets(character.id) : []);
  const autoVisual = useFacingSceneGeneration(
    updated => setMeeting(current => current?.id === updated.id ? updated : current),
    (characterId, updated) => { if (loadFacingSettings().characterId === characterId) setAssets(updated); },
  );
  const activeTarget = { characterId: character?.id ?? "", participantIds };
  const savedSettingsGroups = preferences.groups ?? [];
  const extraSettingsTarget = participantIds.length > 1 && !savedSettingsGroups.some(group => facingGroupSettingsKey(group.participantIds) === facingGroupSettingsKey(participantIds))
    ? activeTarget : undefined;
  const editingTarget = page === "settings" && settingsTarget ? settingsTarget : activeTarget;
  const editingIds = editingTarget.participantIds ?? [editingTarget.characterId];
  const editingMulti = editingIds.length > 1;
  const editingKey = editingMulti ? `group:${facingGroupSettingsKey(editingIds)}` : `character:${editingTarget.characterId}`;
  const editingName = (editingMulti ? preferences.groups?.find(group => facingGroupSettingsKey(group.participantIds) === facingGroupSettingsKey(editingIds))?.name : undefined)
    ?? editingIds.map(id => characters.find(item => item.id === id)?.name ?? "角色").join("、");
  const settingsOwner = characters.find(item => item.id === settingsOwnerId && editingIds.includes(item.id)) ?? characters.find(item => item.id === editingTarget.characterId);
  const current = character ? facingEffectiveSettings(editingTarget.characterId, preferences, editingTarget) : {};
  const referenceSettings = settingsOwner ? preferences.characters[settingsOwner.id]?.autoVisual : undefined;
  const identityId = character ? resolveUserIdentity(character.id, "facing")?.id ?? null : null;
  const groups = useMemo(()=>facingDestinationGroups(draftMeeting && sheet === "new" ? facingParticipantIds(draftMeeting) : participantIds, Object.fromEntries(characters.map(item => [item.id, item.name]))),[assets,castNames,current.portraitId,draftMeeting,sheet]);
  const castKey = [...participantIds].sort().join("|");
  const meetings = useMemo(() => character ? loadFacingMeetings(character.id, identityId, true)
    .filter(item => [...facingParticipantIds(item)].sort().join("|") === castKey && (!item.groupId || item.groupId === preferences.groupId)) : [], [character, identityId, page, castKey, recordRevision]);
  const latest = meetings[0];
  const initialAsset = assets.find(item => item.id === (current.useScene === false ? current.fullPortraitId ?? current.portraitId : current.sceneId ?? current.portraitId));
  const initialGroup = groups.find(group => group.name === (initialAsset ? facingAssetLocation(initialAsset) : undefined)) ?? groups[0];
  const homeScene = resolveFacingScene(latest ? facingMeetingPosition(latest) : facingScenePosition(initialGroup), groups, assets);
  const room = meeting ? resolveFacingScene(facingMeetingPosition(meeting), groups, assets) : homeScene;

  async function selectCharacters(ids: string[], groupId?: string) {
    setError("");
    setPreferences(await saveFacingParticipants(ids, groupId));
    setAssets(loadFacingUsableAssets(ids[0]));setSheet(null);
  }

  function openCharacters() { setSheet("characters"); }

  async function changeSetting(patch: Partial<FacingCharacterSettings>) {
    if (character) {setPreferences(await saveFacingTargetSettings(editingTarget,patch));setAssets(loadFacingUsableAssets(character.id));}
  }

  function commitSetting(patch: Partial<FacingCharacterSettings>) {
    setError("");
    void changeSetting(patch).catch(() => setError("设置保存失败。"));
  }

  function openAssets(from: "settings" | "home" | "room") {
    setAssetEditId(undefined);setAssetOwnerId(from === "settings" ? settingsOwner?.id : character?.id);
    setAssetOrigin(from);
    setPage("assets");
  }

  function openRoom(item: FacingMeeting) {
    unlockAudioPlayback();
    const location=resolveFacingLocation(item);
    setAudioLocation(location?{atlasId:location.atlas.id,placeId:location.place.id}:undefined);
    if(location&&(!item.mapContext||item.mapContext.placeId!==location.place.id))void bindFacingLocation(item,{atlasId:location.atlas.id,placeId:location.place.id}).then(saved=>setMeeting(current=>current?.id===saved.id?saved:current)).catch(()=>setError("地点关联保存失败，可在场景菜单重新选择。"));
    setMeeting(loadFacingMeeting(item.id) ?? item);
    if (item.characterId !== character?.id || item.groupId !== preferences.groupId || [...facingParticipantIds(item)].sort().join("|")!==castKey) {
      setAssets(loadFacingUsableAssets(item.characterId));
      setPreferences(current => ({ ...current, characterId: item.characterId,
        groupId: item.groupId, participantIds: [item.characterId, ...facingParticipantIds(item).filter(id => id !== item.characterId)] }));
      void saveFacingParticipants([item.characterId, ...facingParticipantIds(item).filter(id => id !== item.characterId)], item.groupId)
        .then(setPreferences).catch(() => setError("见面角色选择保存失败。"));
    }
    setPage("room");
  }

  function prepareMeeting(type: FacingMeeting["type"], parent?: FacingMeeting) {
    if (!character) return;
    setError("");
    const preferred = parent ? facingMeetingPosition(parent).sceneName : homeScene.position.sceneName;
    const previousMap=parent?parent.mapContext:latest?.mapContext;
    const preferredGroup=groups.find(group=>previousMap&&group.choiceId===`map:${previousMap.atlasId}|${previousMap.placeId}`)??groups.find(group=>group.name===preferred)??initialGroup;
    setOpeningScene(preferredGroup?facingSceneChoiceId(preferredGroup):FACING_DEFAULT_SCENE);
    const draft = createFacingMeeting(character.id, identityId, type, parent);
    setDraftMeeting(parent ? draft : { ...draft, participantIds, groupId: preferences.groupId });
    setDraftTitle("");setOpeningMemory(false);
    setSheet("new");
  }

  async function startMeeting() {
    if (!draftMeeting || startingRef.current) return;
    startingRef.current=true;setStarting(true);
    setError("");
    try {
      const selected=groups.find(group=>facingSceneChoiceId(group)===openingScene);
      if(groups.length&&!selected)throw new Error("请选择一个可用地点。");
      const position = facingScenePosition(selected);
      const openingRecentMemory=draftMeeting.type==="independent"&&openingMemory?await captureOpeningRecentMemory(facingParticipantIds(draftMeeting),"facing"):undefined;
      const draft={...draftMeeting,title:draftTitle.trim(),openingRecentMemory};
      const started = selected?.mapLocation ? await enterFacingMapPlace({atlasId:selected.mapLocation.atlasId,trip:{placeId:selected.mapLocation.placeId,characterIds:facingParticipantIds(draft),secret:false},visitId:draft.id,leadId:draft.characterId,identityId:draft.identityId,seed:draft}) : await saveFacingMeetingStart(draft, position);
      setPreferences(await saveFacingParticipants(facingParticipantIds(started), started.groupId));
      setSheet(null);
      openRoom(started);
    } catch (cause) {
      setError(cause instanceof Error?cause.message:"新对话保存失败，请重试。");
    } finally { startingRef.current=false;setStarting(false); }
  }

  function openSettings(origin: "home" | "room") {
    setSettingOrigin(origin);setSettingsTab("common");
    setSettingsTarget(origin === "room" && meeting ? {characterId:meeting.characterId,participantIds:facingParticipantIds(meeting)} : activeTarget);
    setSettingsOwnerId(undefined);setPresetId("");setPresetName("");
    setPage("settings");
  }

  async function arriveFromMap(atlas: FacingAtlas, trip: MapTrip, visitId: string) {
    const started=await enterFacingMapPlace({atlasId:atlas.id,trip,visitId,leadId:character?.id??trip.characterIds[0],identityId:mapOrigin==="room"&&meeting?meeting.identityId:identityId,
      seed:mapOrigin==="room"?meeting:undefined,previousMeeting:mapOrigin==="room"?undefined:meeting});
    setPreferences(await saveFacingParticipants(facingParticipantIds(started).length?facingParticipantIds(started):[started.characterId],started.groupId));
    setAssets(loadFacingUsableAssets(started.characterId));openRoom(started);
  }

  async function goToLocation(location?:{atlasId:string;placeId:string}) {
    if(!meeting)return;
    if(!location){setMeeting(await bindFacingLocation(meeting));setAudioLocation(undefined);return;}
    if(meeting.mapContext?.atlasId===location.atlasId&&meeting.mapContext.placeId===location.placeId)return;
    const saved=await enterFacingMapPlace({atlasId:location.atlasId,trip:{placeId:location.placeId,characterIds:facingParticipantIds(meeting),secret:false},visitId:facingId(),leadId:meeting.characterId,identityId:meeting.identityId,seed:meeting});
    setPreferences(await saveFacingParticipants(facingParticipantIds(saved).length?facingParticipantIds(saved):[saved.characterId],saved.groupId));
    setMeeting(saved);setAssets(loadFacingUsableAssets(saved.characterId));setAudioLocation(location);
  }

  useEffect(()=>{if(!initialMeetingId)return;const saved=loadFacingMeeting(initialMeetingId);if(saved)openRoom(saved);else setError("原面对面记录已移除，可以从见面记录选择其他对话。");onLaunchConsumed?.();},[initialMeetingId]);
  const cgSelection = meeting?.customCg ?? meeting?.visual ?? meeting?.lastCg;
  const retryTurn = meeting?.turns.find(turn => turn.id === meeting.failedCg?.turnId) ?? meeting?.turns.at(-1);
  const selectedRoleAssets = cgPicker && meeting ? characters.flatMap(item => loadCgAssets(item.id)).filter(asset =>
    asset.generated && asset.composition === "full" && (asset.userIdentityId == null || asset.userIdentityId === meeting.identityId)
    && facingParticipantIds(meeting).some(id => asset.characterId === id || asset.participantIds?.includes(id))
  ).reverse() : [];
  const personalSettings = settingsOwner && <section className="facing-form facing-personal-settings" aria-label={`${settingsOwner.name}的素材与语音`}>
    {editingMulti && <button type="button" className="facing-small" onClick={()=>setSettingsOwnerId(undefined)}><ChevronLeft size={16}/>返回成员列表</button>}
    <h2 className="facing-record-title">{settingsOwner.name}的素材与语音</h2>
    {editingMulti && <p className="facing-auto-help">素材和语音随角色保存，进入其他多人组时也使用该角色自己的配置。</p>}
    <div className="facing-list facing-settings-list">
      <button type="button" onClick={() => openAssets("settings")}><Images size={18} /><span>场景素材与立绘</span><ChevronRight size={17} /></button>
      <FacingVoiceBinding key={settingsOwner.id} characterId={settingsOwner.id} />
      <label>未配置立绘时的通用NPC<select aria-label="通用NPC性别" value={preferences.characters[settingsOwner.id]?.fallbackNpcGender??"male"} onChange={event=>void saveFacingSettings(settingsOwner.id,{fallbackNpcGender:event.target.value as "male"|"female"}).then(setPreferences).catch(()=>setError("角色设置保存失败。"))}><option value="male">男性立绘</option><option value="female">女性立绘</option></select></label>
    </div>
    {referenceSettings?.referenceMediaRef && <div className="facing-auto-reference">
      <ShownImage mediaRef={referenceSettings.referenceMediaRef} />
      <button type="button" className="facing-small" disabled={savingReference} onClick={() => {
        const ref = referenceSettings.referenceMediaRef;
        if (!ref) return;
        setSavingReference(true);
        void saveFacingSettings(settingsOwner.id, { autoVisual: { referenceMediaRef: undefined, referenceSource: "character" } })
          .then(saved => { setPreferences(saved); return deleteMediaRef(ref); })
          .catch(() => setError("删除旧参考图失败。")).finally(() => setSavingReference(false));
      }}>删除旧参考图</button>
    </div>}
  </section>;
  return <div ref={appRef} className="facing-app" style={{ paddingBottom: pageInset }}>
    <FacingAmbience track={audioPlace?.ambience} location={audioPlace?.name} embedded={page==="room"} onControl={setAmbience}/>
    {page === "home" && <>
      <Header title="面对面" onBack={onClose}>
        {character && <button type="button" className="facing-icon" onClick={() => { setMapOrigin("home"); setPage("map"); }} aria-label="世界地图"><MapIcon size={20} /></button>}
        {character && <button type="button" className="facing-icon" onClick={() => openSettings("home")} aria-label="设置"><Settings2 size={20} /></button>}
      </Header>
      {character ? <>
        <div className="facing-home-stage">
          <FacingStage portrait={homeScene.portrait} scene={homeScene.backdrop} name={character.name} fallback={homeScene.backdrop ? undefined : character.avatar} hideBlank={!!homeScene.backdrop}>
            <div className="facing-home-label"><small>{homeScene.position.sceneName}{participantIds.length > 1 ? ` · ${participantIds.length}人见面` : ""}</small><strong>{castNames}</strong></div>
          </FacingStage>
        </div>
        <footer className="facing-home-actions">
          {latest && <button type="button" className="facing-primary" onClick={() => openRoom(latest)}>继续上次对话<ChevronRight size={18} /></button>}
          <button type="button" className={latest ? "facing-soft" : "facing-primary"} onClick={() => prepareMeeting("main")}><Plus size={17} />开启新对话</button>
          <div className="facing-pair">
            <button type="button" className="facing-link" onClick={openCharacters}><UserRound size={17} />选择见面角色{participantIds.length > 1 ? ` · ${participantIds.length}人` : ""}</button>
            <button type="button" className="facing-link" onClick={() => { setPage("records"); }}><History size={16} />见面记录</button>
          </div>
        </footer>
      </> : <div className="facing-home-empty"><UserRound size={48} strokeWidth={1.2} />
        <button type="button" className="facing-primary" onClick={openCharacters} disabled={!characters.length}>选择角色</button>
        {!characters.length && <p>先在角色库里添加一位角色。</p>}
      </div>}
    </>}
    {page === "room" && character && meeting && <FacingRoom key={meeting.id} character={character} meeting={meeting} settings={current}
      initialDraft={roomDrafts.current.get(meeting.id)?.text} initialPhoto={roomDrafts.current.get(meeting.id)?.photo} onDraft={(text,photo)=>roomDrafts.current.set(meeting.id,{text,photo})}
      portrait={room.portrait} scene={room.backdrop} position={room.position} scenes={groups} onMeeting={setMeeting} onParticipantsChange={()=>{setPreferences(loadFacingSettings());if(character)setAssets(loadFacingUsableAssets(character.id));}} ambience={ambience} locationOptions={facingMeetingLocationCandidates(meeting)} onLocation={goToLocation}
      autoAsset={cgSelection ? loadCgAssets(cgSelection.characterId ?? meeting.characterId).find(asset => asset.id === cgSelection.assetId) : undefined} autoProgress={autoVisual.progress[meeting.id]}
      onCompleted={completed => autoVisual.check(completed, character)} onRetryCg={()=>setRetryCg(true)} onCustomCg={()=>setCgPicker(true)}
      onMap={() => { setMapOrigin("room"); setPage("map"); }}
      onStory={async()=>{await continueFacingInStory(loadFacingMeeting(meeting.id)??meeting,loadUserIdentities().find(item=>item.id===meeting.identityId)??resolveUserIdentity(character.id,"facing"));window.dispatchEvent(new CustomEvent("open-app",{detail:{appId:"story"}}));}}
      onScene={async id=>{const group=groups.find(item=>facingSceneChoiceId(item)===id);if(group?.mapLocation)await goToLocation(group.mapLocation);else if(group)setMeeting(await changeFacingScene(meeting.id,facingScenePosition(group)));}}
      onPortraitLayout={async (owner,id,layout)=>{const previous=loadFacingSettings().characters[owner];setPreferences(await saveFacingSettings(owner,{portraitLayouts:{...previous?.portraitLayouts,[id]:layout}}));}}
      onSettings={() => openSettings("room")} onEnd={() => { setMeeting(undefined); setPage("home"); }}
      onSpeechInput={value => commitSetting({ speechInput: value })} />}
    {page === "settings" && character && <>
      <Header title="面对面设置" onBack={() => setPage(settingOrigin)} />
      <main className="facing-scroll facing-form" key={`settings:${editingKey}:${presetRevision}`}>
        <label className="facing-setting-owner">当前设置对象<select aria-label="当前设置对象" value={editingKey} disabled={savingReference} onChange={event=>{
          const value=event.target.value;
          const group=preferences.groups?.find(item=>`group:${facingGroupSettingsKey(item.participantIds)}`===value);
          if(group)setSettingsTarget({characterId:group.participantIds[0],participantIds:group.participantIds});
          else if(extraSettingsTarget&&value===`group:${facingGroupSettingsKey(extraSettingsTarget.participantIds)}`)setSettingsTarget(extraSettingsTarget);
          else if(value.startsWith("character:"))setSettingsTarget({characterId:value.slice(10),participantIds:[value.slice(10)]});
          setSettingsOwnerId(undefined);setSettingsTab("common");setPresetId("");setPresetName("");setError("");
        }}>
          <optgroup label="单人">{characters.map(item=><option key={item.id} value={`character:${item.id}`}>{item.name}</option>)}</optgroup>
          <optgroup label="多人组">{savedSettingsGroups.map(group=><option key={group.id} value={`group:${facingGroupSettingsKey(group.participantIds)}`}>{group.name}</option>)}
            {extraSettingsTarget&&<option value={`group:${facingGroupSettingsKey(extraSettingsTarget.participantIds)}`}>{castNames}</option>}
          </optgroup>
        </select></label>
        <p className="facing-settings-scope-note">{editingMulti?`这套参数只用于「${editingName}」这个多人组。`:`这套参数只用于与${editingName}的单人见面。`}</p>
        {editingMulti && <nav className="facing-segments" role="tablist" aria-label="面对面设置范围">
          <button type="button" role="tab" aria-selected={settingsTab==="common"} aria-pressed={settingsTab==="common"} onClick={()=>setSettingsTab("common")}>本组参数</button>
          <button type="button" role="tab" aria-selected={settingsTab==="character"} aria-pressed={settingsTab==="character"} onClick={()=>{setSettingsTab("character");setSettingsOwnerId(undefined);}}>成员素材与语音</button>
        </nav>}
        {settingsTab === "character" ? <section className="facing-form facing-personal-settings" role="tabpanel" aria-label="角色素材与语音">
          {settingsOwnerId ? personalSettings : <>
            <p className="facing-auto-help">选择角色，进入该角色的素材与语音设置。</p>
            <div className="facing-list facing-settings-members">{editingIds.map(id=>{
              const member=characters.find(item=>item.id===id);if(!member)return null;
              return <button type="button" key={id} aria-label={`设置${member.name}的素材与语音`} onClick={()=>setSettingsOwnerId(id)}>
                <span className="facing-target-avatar">{member.avatar?<ShownImage mediaRef={member.avatar}/>:member.name.slice(0,1)}</span>
                <span><strong>{member.name}</strong><small>立绘 · 场景素材 · 参考图 · 语音</small></span><ChevronRight size={17}/>
              </button>;
            })}</div>
          </>}
        </section> : <section className="facing-form" role={editingMulti?"tabpanel":undefined} aria-label={editingMulti?"本组参数":"个人设置"}>
        {!editingMulti && personalSettings}
        <div className="facing-list">
          <button type="button" onClick={() => { setMapSettingsOrigin("settings"); setPage("map-settings"); }}><MapIcon size={18} /><span>地图设置</span><ChevronRight size={17} /></button>
          <button type="button" onClick={()=>{setAssetOrigin("settings");setAssetEditId(undefined);setPage("shared-assets");}}><Images size={18}/><span>通用场景素材</span><ChevronRight size={17}/></button>
          <button type="button" onClick={()=>setPage("products")}><Images size={18}/><span>生图成品</span><ChevronRight size={17}/></button>
        </div>
        <section className="facing-form" key={`presets:${editingKey}`} aria-label="参数预设">
          <h2 className="facing-record-title">参数预设</h2>
          <p className="facing-auto-help">保存 CG、生成要求和外观数值。应用预设只修改当前{editingMulti?"多人组":"角色"}。</p>
          <div className="facing-preset-row"><input aria-label="预设名称" value={presetName} placeholder="预设名称" onChange={event => setPresetName(event.target.value)} />
            <button type="button" className="facing-small" aria-label="保存当前参数" disabled={!presetName.trim()} onClick={() => void saveFacingPreset(presetName,editingTarget).then(setPreferences).catch(cause => setError(String(cause)))}>保存</button></div>
          <div className="facing-preset-row"><select aria-label="选择参数预设" value={presetId} onChange={event => setPresetId(event.target.value)}><option value="">选择预设</option>{preferences.presets?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
            <button type="button" className="facing-small" aria-label="应用预设" disabled={!presetId} onClick={() => void applyFacingPreset(presetId,editingTarget).then(saved=>{setPreferences(saved);setPresetRevision(value=>value+1);}).catch(cause => setError(String(cause)))}>应用</button></div>
        </section>
        <section className="facing-form" key={`cg:${presetId}`} aria-label="生成 CG 图（新画面）">
          <h2 className="facing-record-title">生成 CG 图（新画面）</h2>
          <div className="facing-list facing-settings-list facing-auto-settings">
            <label>每 N 轮生成 CG 图<input type="checkbox" role="switch" checked={current.autoVisual?.enabled === true}
              onChange={event => commitSetting({ autoVisual: { enabled: event.target.checked } })} /></label>
            <label>生图前跳过 NSFW 场景<input type="checkbox" role="switch" checked={current.autoVisual?.skipNsfw === true}
              onChange={event => commitSetting({ autoVisual: { skipNsfw: event.target.checked } })} /></label>
            <label>生图间隔（轮）<input type="number" min={1} step={1} inputMode="numeric" defaultValue={current.autoVisual?.interval ?? FACING_VISUAL_INTERVAL}
              onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
              onBlur={event => {
                const previous = current.autoVisual?.interval ?? FACING_VISUAL_INTERVAL;
                const value = event.currentTarget.valueAsNumber;
                if (!Number.isSafeInteger(value) || value < 1) event.currentTarget.value = String(previous);
                else if (value !== previous) commitSetting({ autoVisual: { interval: value, displayRounds: Math.min(facingCgDisplayRounds(current.autoVisual), value - 1) } });
              }} /></label>
            <label>CG 自动展示轮数<input type="number" min={0} max={Math.max(0,(current.autoVisual?.interval??FACING_VISUAL_INTERVAL)-1)} step={1} key={`display:${current.autoVisual?.interval}:${current.autoVisual?.displayRounds}`} defaultValue={facingCgDisplayRounds(current.autoVisual)} onBlur={event=>{const value=event.currentTarget.valueAsNumber;const max=Math.max(0,(current.autoVisual?.interval??FACING_VISUAL_INTERVAL)-1);if(!Number.isSafeInteger(value)||value<0||value>max){event.currentTarget.value=String(facingCgDisplayRounds(current.autoVisual));return;}commitSetting({autoVisual:{displayRounds:value}});}}/></label>
            <p className="facing-auto-help">展示轮数必须小于生图间隔。0 表示仅手动查看；图片显示后开始计数，一次完整对话回复算一轮。</p>
            <label>CG 生图额外要求<textarea key={`cg-prompt:${current.autoVisual?.extraPrompt}`} defaultValue={current.autoVisual?.extraPrompt??""} placeholder="例如：用户第一视角、真实摄影、温馨光线、增强代入感……" onBlur={e=>commitSetting({autoVisual:{extraPrompt:e.target.value}})}/></label>
            <label>人物参考方式<select value={current.autoVisual?.referenceMode ?? "depicted"} onChange={event => commitSetting({autoVisual:{referenceMode:event.target.value as "text"|"depicted"}})}><option value="depicted">按本张画面的出镜角色</option><option value="text">纯文字生图</option></select></label>

          </div>
          <p className="facing-auto-help">普通情绪只切换所选立绘。达到轮次后直接生成一张新的完整画面，使用当前场景背景、人物参考图和本轮描述；不复用旧图。CG 按展示轮数自动恢复，也可用顶部双人按钮手动打开或关闭；换地点时恢复新场景。底下的背景和立绘照常随对话更新。</p>
        </section>
        <h2 className="facing-record-title">生成要求</h2>
        <div className="facing-list facing-settings-list">
          <label>生成格式<select aria-label="生成格式" value={current.replyFormat??"alternating"} onChange={e=>commitSetting({replyFormat:e.target.value as FacingCharacterSettings["replyFormat"]})}>{Object.entries(FACING_REPLY_FORMATS).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
          <label>对话符号<select aria-label="对话符号" value={current.dialogueNotation??"plain"} onChange={e=>commitSetting({dialogueNotation:e.target.value as FacingCharacterSettings["dialogueNotation"]})}>{Object.entries(FACING_DIALOGUE_NOTATIONS).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
          <label>额外提示词<textarea key={`reply-prompt:${current.extraPrompt}`} defaultValue={current.extraPrompt??""} placeholder="统一文风、人称、避免的套话等，每次生成回复时带入" onBlur={e=>commitSetting({extraPrompt:e.target.value})}/></label>
          <label>回复长度<select value={current.length ?? "short"} onChange={event => commitSetting({ length: event.target.value as FacingCharacterSettings["length"] })}>
            {Object.entries(FACING_REPLY_LENGTHS).map(([value, option]) => <option key={value} value={value}>{option.label} · 约 {option.characters} 字</option>)}
            <option value="custom">自定义字数</option>
          </select></label>
          {current.length === "custom" && <label>自定义回复字数<input aria-label="自定义回复字数" type="number" min={1} max={10000} step={1} defaultValue={current.customReplyLength ?? 150}
            onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
            onBlur={event => { const value = Number(event.target.value); if (Number.isFinite(value) && value >= 1) commitSetting({ customReplyLength: Math.min(10000, Math.round(value)) }); }} /></label>}
          <label>播放角色语音<input type="checkbox" role="switch" checked={current.voice !== false} onChange={event => commitSetting({ voice: event.target.checked })} /></label>
          <label>读写角色记忆<input type="checkbox" role="switch" checked={current.memory !== false} onChange={event => commitSetting({ memory: event.target.checked })} /></label>
        </div>
        <section className="facing-form" aria-label="对话外观">
          <h2 className="facing-record-title">对话外观</h2>
          <div className="facing-list facing-settings-list facing-appearance">
            <label>气泡颜色<input type="color" value={current.appearance?.bubbleColor ?? FACING_DEFAULT_APPEARANCE.bubbleColor}
              onChange={event => commitSetting({ appearance: { ...current.appearance, bubbleColor: event.target.value } })} /></label>
            <label>气泡不透明度<input type="range" min={15} max={100} defaultValue={current.appearance?.opacity ?? FACING_DEFAULT_APPEARANCE.opacity}
              onPointerUp={event => commitSetting({ appearance: { ...current.appearance, opacity: Number(event.currentTarget.value) } })}
              onKeyUp={event => commitSetting({ appearance: { ...current.appearance, opacity: Number(event.currentTarget.value) } })} /></label>
            <label>文字颜色<input type="color" value={current.appearance?.textColor ?? FACING_DEFAULT_APPEARANCE.textColor}
              onChange={event => commitSetting({ appearance: { ...current.appearance, textColor: event.target.value } })} /></label>
            <label>文字大小<select value={current.appearance?.textSize ?? FACING_DEFAULT_APPEARANCE.textSize}
              onChange={event => commitSetting({ appearance: { ...current.appearance, textSize: Number(event.target.value) } })}>
              {[12, 13, 14, 15, 16, 17, 18, 20, 22].map(size => <option key={size} value={size}>{size} px</option>)}
            </select></label>
          </div>
        </section>
        </section>}
      </main>
    </>}
    {(page === "map" || (page === "map-settings" && mapSettingsOrigin === "map")) && character &&
      <div style={{ display: page === "map" ? "flex" : "none", flex: 1, minHeight: 0 }}>
        <FacingMapApp character={character} characters={characters} currentMeeting={mapOrigin==="room"?meeting:undefined} initialParticipantIds={participantIds}
          onRecordsChanged={()=>{setMeeting(current=>current?loadFacingMeeting(current.id)??undefined:current);setRecordRevision(value=>value+1);}}
          onBack={() => setPage(mapOrigin)} onSettings={() => { setMapSettingsOrigin("map"); setPage("map-settings"); }} onArrive={arriveFromMap} onLocation={setAudioLocation} />
      </div>}
    {page === "map-settings" && <FacingMapSettings onBack={() => setPage(mapSettingsOrigin)} />}
    {page === "assets" && character && <FacingAssets key={assetOwnerId??character.id} character={characters.find(item=>item.id===assetOwnerId)??character} assets={loadFacingAssets(assetOwnerId??character.id)} groups={groupFacingScenes(loadFacingAssets(assetOwnerId??character.id))} initialAssetId={assetEditId}
      onBack={() => setPage(assetOrigin)} onChange={() => { setAssets(loadFacingUsableAssets(character.id));setPreferences(loadFacingSettings()); }}
      onDelete={async assetIds => {
        await deleteFacingAssets(assetOwnerId??character.id, assetIds);
        setAssets(loadFacingUsableAssets(character.id));
        setPreferences(loadFacingSettings());
      }} />}
    {page === "shared-assets" && <FacingAssets character={{id:FACING_SHARED_CHARACTER_ID,name:"通用场景",avatar:"",createdAt:"",updatedAt:""} as Character} assets={loadFacingAssets(FACING_SHARED_CHARACTER_ID)} groups={groupFacingScenes(loadFacingAssets(FACING_SHARED_CHARACTER_ID))} initialAssetId={assetEditId} onBack={()=>setPage(assetOrigin)} onChange={()=>{if(character)setAssets(loadFacingUsableAssets(character.id));setRecordRevision(v=>v+1);}} onDelete={async ids=>{await deleteFacingAssets(FACING_SHARED_CHARACTER_ID,ids);if(character)setAssets(loadFacingUsableAssets(character.id));}}/>}
    {page === "products" && <FacingProducts onChange={()=>{if(character)setAssets(loadFacingUsableAssets(character.id));}} assets={participantIds.flatMap(loadFacingAssets)} onBack={()=>setPage("settings")}/>}
    {page === "records" && character && <FacingRecords records={meetings} scope={{identityId,participantIds}}
      characters={characters.filter(item=>participantIds.includes(item.id))} name={preferences.groups?.find(group=>group.id===preferences.groupId)?.name??castNames}
      userName={loadUserIdentities().find(item=>item.id===identityId)?.name??resolveUserIdentity(character.id,"facing")?.name??"你"}
      onBack={()=>setPage("home")} onOpen={item=>{setRecord(item);setPage("record");}} onNew={()=>prepareMeeting("main")}
      onChanged={(saved,removed=[])=>{setPreferences(loadFacingSettings());setRecordRevision(value=>value+1);setMeeting(current=>current?(removed.includes(current.id)?undefined:saved?.id===current.id?saved:loadFacingMeeting(current.id)??undefined):current);}}/>}
    {page === "record" && character && record && <MeetingTranscript record={record} character={character}
      onBack={() => setPage("records")} onContinue={() => openRoom(record)} />}
    {sheet === "characters" && <FacingTargetPicker characters={characters} groups={preferences.groups??[]} participantIds={participantIds} groupId={preferences.groupId}
      onClose={()=>setSheet(null)} onSelect={selectCharacters} onSave={async ids=>{
        const saved=await saveFacingGroup("",ids);setPreferences(saved);setAssets(loadFacingUsableAssets(saved.characterId!));setSheet(null);
      }} onDelete={async id=>{
        setPreferences(await deleteFacingGroup(id));setRecordRevision(value=>value+1);
        setMeeting(current=>current?.groupId===id?{...current,groupId:undefined}:current);
        setRecord(current=>current?.groupId===id?{...current,groupId:undefined}:current);
      }} />}
    {sheet === "new" && <FacingSheet title="新建对话" close={() => { if (!starting) setSheet(null); }}>
      <label className="facing-catalog-field">对话名称<input aria-label="新对话名称" value={draftTitle} disabled={starting} onChange={event=>setDraftTitle(event.target.value)} placeholder="可不填，见面后自动命名" maxLength={100}/></label>
      <div className="facing-segments" role="group" aria-label="见面模式"><button type="button" disabled={starting} aria-pressed={draftMeeting?.type!=="independent"} onClick={()=>setDraftMeeting(current=>current?{...current,type:"main"}:current)}>普通见面</button><button type="button" disabled={starting} aria-pressed={draftMeeting?.type==="independent"} onClick={()=>setDraftMeeting(current=>current?{...current,type:"independent"}:current)}>独立见面</button></div>
      {draftMeeting?.type==="independent"&&<><label className="facing-catalog-option"><span>开场接入角色最近记忆</span><input type="checkbox" checked={openingMemory} disabled={starting} onChange={event=>setOpeningMemory(event.target.checked)}/></label><p className="facing-hint">只读取创建时的最近记忆，本次独立见面不写回角色记忆。</p></>}
      <label className="facing-opening-scene">开场场景<select value={openingScene} disabled={starting} onChange={event => setOpeningScene(event.target.value)}>
        {groups.length ? groups.map(group => <option key={facingSceneChoiceId(group)} value={facingSceneChoiceId(group)}>{group.label??group.name}</option>) : <option>{FACING_DEFAULT_SCENE}</option>}
      </select></label>
      <p className="facing-hint">可以选择地图中的游乐园、商场等大地点，不需要先添加背景素材。</p>
      <fieldset className="facing-cast-picker" disabled={starting || !!draftMeeting?.parentId}>
        <legend>在场角色 · 可多选</legend>
        <p className="facing-hint">多人时随机选取部分角色接话，顺序随机。按各自绑定的语音依次播放。</p>
        <div className="facing-choices">{characters.map(item => {
          const checked = !!draftMeeting && facingParticipantIds(draftMeeting).includes(item.id);
          return <button type="button" key={item.id} className="facing-small" aria-pressed={checked}
            disabled={item.id === character?.id} onClick={() => setDraftMeeting(current => current ? { ...current,
              participantIds: checked ? facingParticipantIds(current).filter(id => id !== item.id) : [...facingParticipantIds(current), item.id] } : current)}>
            {item.name}{checked ? " ✓" : ""}</button>;
        })}</div>
      </fieldset>
      {error&&<p className="facing-error" role="alert">{error}</p>}
      <button type="button" className="facing-primary" disabled={starting} onClick={() => void startMeeting()}>{starting?"正在创建…":"开始对话"}</button>
    </FacingSheet>}
    {cgPicker && meeting && <FacingSheet title="自定义 CG" close={() => setCgPicker(false)}>
      <p className="facing-auto-help">显示所选成品，直到下一张 CG 生成成功。</p>
      {selectedRoleAssets.length ? <div className="facing-custom-cg-grid">{selectedRoleAssets.map(asset =>
        <CustomCgOption key={asset.id} asset={asset} onPick={() => {
          void setFacingCustomCg(meeting.id, asset).then(saved => { setMeeting(saved); setCgPicker(false); })
            .catch(error => setError(String(error)));
        }} />)}</div> : <p>该角色还没有 CG 成品。</p>}
    </FacingSheet>}
    {retryCg&&meeting&&<FacingSheet title="重新生成 CG" close={()=>setRetryCg(false)}><FacingCgEditor initial={{description:retryTurn?.visualDescription,depictedCharacterIds:retryTurn?.depictedCharacterIds,userVisible:retryTurn?.userVisible,referenceMode:retryTurn?.visualReferenceMode??current.autoVisual?.referenceMode}} participantIds={facingParticipantIds(meeting)} onCancel={()=>setRetryCg(false)} onGenerate={async draft=>{await autoVisual.retry(meeting.id,draft);setRetryCg(false);}}/></FacingSheet>}
    {error && <p className="facing-global-error" role="alert">{error}</p>}
  </div>;
}


function CustomCgOption({ asset, onPick }: { asset: FacingAsset; onPick: () => void }) {
  const [image, setImage] = useState<string>();
  useEffect(() => {
    let live = true;
    void getThemeAssetDataUrl(asset.mediaId).then(value => { if (live) setImage(value ?? undefined); }).catch(() => {});
    return () => { live = false; };
  }, [asset.mediaId]);
  return <button className="facing-small" type="button" onClick={onPick}>
    {image && <img src={image} alt="" loading="lazy" />}<span>{asset.name}</span>
  </button>;
}
