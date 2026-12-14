const { assert, load, mock, tick } = require("./helpers/component-test-env.cjs");

const original = "data:image/png;base64,Y2FyZA==";
const originalChat = "data:image/png;base64,Y2hhdA==";
const newPhoto = "data:image/png;base64,cGhvdG8=";
const fromAsset = "data:image/png;base64,YXNzZXQ=";

mock("lib/chat-asset-storage.ts", {
    getChatImageFromIndexedDB: async id => id === "actual-photo" ? fromAsset : null,
});
mock("lib/user-avatar-image.ts", {
    fileToUserAvatarDataUrl: async blob => {
        assert.equal(blob.type, "image/png");
        assert.equal(await blob.text(), "photo");
        return newPhoto;
    },
});

async function main() {
    const kv = load("lib/kv-db.ts");
    await kv.hydrateKvDb();
    const chat = load("lib/chat-storage.ts");
    await chat.hydrateChatStorage();
    const characters = load("lib/character-storage.ts");
    const { storeMediaBlob } = load("lib/media-cache-storage.ts");
    const { inferAvatarDecisionFromReply } = load("lib/chat-avatar-intent.ts");
    assert.equal(inferAvatarDecisionFromReply("不用谢呀，已经换好了。"), "accepted");
    assert.equal(inferAvatarDecisionFromReply("我还没换好，等会再说。"), null);
    assert.equal(inferAvatarDecisionFromReply("[接受头像推荐][拒绝头像推荐]"), "declined");

    const role = id => ({
        id, name: id, wechatID: id, createdAt: "", updatedAt: "", avatar: original,
    });
    characters.saveCharacters([role("card"), { ...role("chat"), chatAvatar: originalChat, chatAvatarEnabled: true }, role("broken")]);
    await tick();

    const eventName = chat.CHAT_AVATAR_RECOMMENDATION_RESOLVED_EVENT;
    const getCharacter = id => characters.loadCharacters().find(item => item.id === id);
    const sendImage = (sessionId, mediaUrl, content = "可以把这张设为你的头像吗？") =>
        chat.pushChatMessage({ role: "user", sessionId, mediaType: "image", mediaUrl, content });
    async function reply(sessionId, rawResponseText, extra = {}) {
        let handler;
        let timer;
        try {
            const result = new Promise((resolve, reject) => {
                handler = event => { if (event.detail.sessionId === sessionId) resolve(event.detail); };
                timer = setTimeout(() => reject(new Error("Avatar status was not reported")), 3500);
                window.addEventListener(eventName, handler);
            });
            chat.pushChatMessage({ role: "assistant", sessionId, content: rawResponseText, rawResponseText, ...extra });
            return await result;
        } finally {
            clearTimeout(timer);
            window.removeEventListener(eventName, handler);
        }
    }

    const card = chat.createOrGetSession("card", null);
    const actual = sendImage(card.id, "asset://actual-photo");
    assert.equal((await reply(card.id, "已经换好了，看看喜欢吗？")).accepted, true);
    assert.equal(getCharacter("card").avatar, fromAsset);
    assert.equal(chat.loadChatMessages(card.id).find(item => item.id === actual.id).mediaData.avatarRecommendationStatus, "accepted");

    const scoped = chat.createOrGetSession("chat", null);
    const ref = await storeMediaBlob(new Blob(["photo"], { type: "image/png" }), "image/png", "image");
    sendImage(scoped.id, ref, "");
    chat.pushChatMessage({ role: "assistant", sessionId: scoped.id, content: "这张很好看", rawResponseText: "这张很好看" });
    chat.pushChatMessage({ role: "user", sessionId: scoped.id, content: "把刚才那张设为你的头像" });
    assert.equal((await reply(scoped.id, "好，就用这一张。[接受头像推荐]")).accepted, true);
    assert.equal(chat.resolveChatCharacterAvatar(getCharacter("chat")), newPhoto);
    assert.equal(getCharacter("chat").avatar, original, "a chat-only avatar keeps the character card untouched");
    const persisted = JSON.parse(await kv.kvReadPersisted("ai_phone_characters_v1"));
    assert.equal(persisted.find(item => item.id === "chat").chatAvatar, newPhoto);

    sendImage(scoped.id, original);
    assert.equal((await reply(scoped.id, "我还是想继续用现在的头像。[拒绝头像推荐]")).accepted, false);
    assert.equal(getCharacter("chat").chatAvatar, newPhoto);

    const broken = chat.createOrGetSession("broken", null);
    const missing = sendImage(broken.id, "asset://missing");
    const failure = await reply(broken.id, "[接受头像推荐]");
    assert.match(failure.error, /找不到原图/);
    assert.equal(chat.loadChatMessages(broken.id).find(item => item.id === missing.id).mediaData?.avatarRecommendationStatus, undefined);
    assert.equal(getCharacter("broken").avatar, original);

    console.log("PASS private chat avatar: natural and explicit decisions, stored images, chat-only settings, refusal and failed reads.");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
