import { loadMomentsConfig } from "./moments-storage";
import { queueMomentsTask } from "./moments-task-queue";
import { getChatImageFromIndexedDB } from "./chat-asset-storage";
import { loadChatScope } from "./chat-scope-storage";
import { generateImageFromConfiguredApi, resolveConfiguredImageGenerationSettings } from "./image-generation-service";
import { resolveUserIdentity, loadUserIdentities } from "./settings-storage";

export function isMomentEmptyScene(description: string) {
    return /无人出镜|无人物|没有(?:任何)?(?:人物|行人|人影)|不(?:出现|包含|添加)(?:任何)?(?:人物|行人|人影)|(?:无人|空无一人)的?(?:空景|街道|房间|海滩)|\b(?:no (?:people|humans|persons)|no one (?:in frame|visible)|unoccupied|empty (?:room|street|beach))\b/i.test(description);
}

type MomentPhotoOptions = {
    characterId?: string;
    identityId?: string | null;
    characterReference: boolean;
    userReference: boolean;
    noPeople?: boolean;
    signal?: AbortSignal;
    priority?: boolean;
};

export function generateMomentPhoto(description: string, options: MomentPhotoOptions) {
    const legacy = loadMomentsConfig().imageMode === "legacy";
    return queueMomentsTask(() => generatePhoto(description, options, legacy), options.priority);
}

async function generatePhoto(description: string, options: MomentPhotoOptions, legacy: boolean) {
    options.signal?.throwIfAborted();
    const settings = resolveConfiguredImageGenerationSettings(options.characterId, "moments");
    const identityId = options.identityId ?? loadChatScope().userIdentityId;
    const identity = identityId ? loadUserIdentities().find(item => item.id === identityId)
        : resolveUserIdentity(options.characterId, "moments");
    const noPeople = options.noPeople === true || (!legacy && isMomentEmptyScene(description));
    async function available(ref: { assetId?: string; enabled?: boolean } | undefined) {
        return Boolean(ref?.enabled !== false && ref?.assetId && await getChatImageFromIndexedDB(ref.assetId).catch(() => null));
    }
    const canAttach = !noPeople && settings.provider !== "novelai";
    const [character, user] = await Promise.all([
        canAttach && options.characterReference && options.characterId
            ? available(settings.characterReferences?.[options.characterId]) : false,
        canAttach && options.userReference && identity
            ? available(settings.userReferences?.[identity.id]) : false,
    ]);
    return generateImageFromConfiguredApi({
        description, characterId: options.characterId, appId: "moments", settings,
        referenceSelection: { character, user, identity }, composition: noPeople ? "no-people" : legacy ? undefined : "explicit-people",
        persistResult: false, signal: options.signal,
    });
}
