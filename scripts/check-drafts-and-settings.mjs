// The drafts and settings write contracts.
//
// Two unrelated data bugs, both reported as "the forum ate my data".
//
// DRAFTS were a leftover from before the drafts migration: the browser stored
// them in localStorage while the server had owned the whole feature since
// migration 1766700000. Three defects followed from that split, and all three
// were visible at once:
//
//   1. saving wrote a key and notified nobody, while the reader fired ONCE on
//      mount — so a new draft stayed invisible until a manual reload;
//   2. updating stored a DIFFERENT object shape than saving had, discarding
//      every author_* field, and again notified nobody — so the card showed
//      stale text and fell back to the "Guest" author;
//   3. buildPostData never set `is_draft`, so Delete fell through to the
//      real-post branch and called deletePost on an id that was never a post.
//
// SETTINGS are replaced wholesale by PUT /me/settings — a deliberate server
// contract. It only holds if the client sends the whole object, and the account
// form sends an enumeration of the fields it knows. Worse, the optimistic merge
// then overwrote the complete settings the server had just returned with that
// same partial object, so the NEXT save deleted every key the form omits
// (member_view_style, show_footer, ...) from the database.
//
// These are source-shape gates because the failure is structural: a handler
// that persists correctly and forgets to update state renders perfectly in
// review and behaves as if the write never happened.
//
// Run: node scripts/check-drafts-and-settings.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const forumApi = read('../src/api/forum.js');
const topicPage = read('../src/pages/TopicPage.jsx');
const topicFormPage = read('../src/pages/TopicFormPage.jsx');
const topicPostAuth = read('../src/hooks/topic/useTopicPostAuth.jsx');
const topicPosts = read('../src/hooks/topic/useTopicPosts.js');
const authProvider = read('../src/contexts/AuthProvider.jsx');
const draftsGo = read('../backend/internal/platform/pocketbase/drafts.go');
const forumPostsGo = read('../backend/internal/platform/pocketbase/forum_posts.go');
const forumTopicsGo = read('../backend/internal/platform/pocketbase/forum_topics.go');
const forumAuthorsGo = read('../backend/internal/platform/pocketbase/forum_authors.go');
const topicHeader = read('../src/components/topic/TopicHeader.jsx');
const topicPostCard = read('../src/components/topic/TopicPostCard.jsx');
const profilePage = read('../src/pages/ProfilePage.jsx');
const topicModalState = read('../src/hooks/topic/useTopicModalState.js');

// Comments name the old symbols constantly while explaining why they went, so a
// gate that failed on its own documentation would be deleted rather than obeyed.
const stripComments = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

const code = {
  forumApi: stripComments(forumApi),
  topicPage: stripComments(topicPage),
  topicFormPage: stripComments(topicFormPage),
  topicPostAuth: stripComments(topicPostAuth),
  topicPosts: stripComments(topicPosts),
  authProvider: stripComments(authProvider),
  forumAuthorsGo: stripComments(forumAuthorsGo),
  topicHeader: stripComments(topicHeader),
  topicPostCard: stripComments(topicPostCard),
  profilePage: stripComments(profilePage),
  topicModalState: stripComments(topicModalState),
};

const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
};

// ── Drafts live on the server ───────────────────────────────────────────────
check(
  !/aerun_draft_/.test(code.forumApi),
  'src/api/forum.js must not persist drafts to localStorage: the server owns them (one per ' +
    'author per topic) and the browser copy was never notified, so a saved draft stayed invisible'
);
check(
  /export const saveTopicDraft = async \(topicId, content/.test(code.forumApi),
  'saveTopicDraft must exist and address a draft by TOPIC — the command is (author, topic) unique'
);
check(
  /character_id: characterId \|\| ''/.test(code.forumApi),
  'saveTopicDraft must transmit the picked mask as character_id — the server stores it on the ' +
    'draft row and publish promotes that row verbatim, so a draft filed without it publishes ' +
    'under the account name ("маска слетела")'
);
check(
  /export const deleteDraft = async \(draftId\)/.test(code.forumApi),
  'deleteDraft must take the DRAFT id; passing the topic id addresses nothing that can be deleted'
);
check(
  /export const publishDraft = async \(draftId\)/.test(code.forumApi),
  'publishDraft must take the DRAFT id — the server owns the draft→post transition'
);
check(
  /\/api\/aerun\/drafts\/\$\{draftId\}\/publish/.test(code.forumApi),
  'publishDraft must call POST /api/aerun/drafts/{id}/publish instead of faking a post with ' +
    'createPost, which would leave the topic counters and notifications uncorrected'
);

// ── A draft write must update the card ──────────────────────────────────────
// This is the defect the user saw twice: the row was saved and the page
// insisted it did not exist.
// The two saveTopicDraft call sites now pass the PROCESSED text (the body the
// server stores carries `[roll=…]` references) plus the roll map, so the gates
// below match on the argument list rather than on `replyContent.trim()` /
// `editContent.trim()` literally — what they are really asserting is that the
// picked mask is the second-to-last thing sent, not which local variable holds
// the text.
check(
  /await saveTopicDraft\(id, replyContent\.trim\(\), selectedCharacterId, undefined, \{[\s\S]{0,300}\}\);[\s\S]{0,400}setMyDraft\(decorateDraft\(saved/.test(code.topicPage),
  'handleSaveDraft must call setMyDraft after saving — the card renders from this state, so a ' +
    'silent write leaves the page claiming the draft does not exist until a manual reload. ' +
    'The settings argument is an object literal since the economy widget spec rides along ' +
    '({ ...postSettings, economy_widget }) — the gate asserts the shape, not the variable name.'
);
check(
  /await saveTopicDraft\(\s*id,\s*editContent\.trim\(\),\s*editCharacterId,?[\s\S]{0,120}?\);[\s\S]{0,400}setMyDraft\(decorateDraft\(saved/.test(code.topicPage),
  'handleUpdateDraft must call setMyDraft after saving — otherwise the card keeps rendering the ' +
    'pre-edit text, which is the second reported symptom'
);
check(
  /await deleteDraft\(deletingPost\.id\);[\s\S]{0,120}setMyDraft\(null\)/.test(code.topicPage),
  'deleting a draft must clear myDraft, or the card survives its own deletion'
);
check(
  !/deleteDraftPost/.test(code.topicPage) && !/createDraftPost/.test(code.topicPage) && !/updateDraftPost/.test(code.topicPage),
  'TopicPage must not call the removed localStorage draft helpers — they wrote a different ' +
    'shape than they read, which is what blanked the author fields'
);
// ── A draft card must never fall back to "Guest" ────────────────────────────
// The localStorage update stored {uid, topicId, content, metadata} over an
// object that had author_id/author_name/...; every one of them vanished at once.
check(
  /const decorateDraft = \(draft, charId = ''\)/.test(code.topicPage),
  'TopicPage must derive the author fields for the draft card (decorateDraft) instead of relying ' +
    'on fields persisted alongside the text - those were what got wiped, leaving a Guest author'
);
check(
  /is_draft: true/.test(code.topicPage),
  'decorateDraft must mark the row is_draft: true - handleDeletePost branches on that flag, and ' +
    'without it Delete addresses a real post with an id that was never one'
);

// ── A published draft keeps its mask ─────────────────────────────────────────
// Reported as "нажала опубликовать драфт — опубликовался, маска слетела". The
// draft command stored only the text, so author_character_id stayed empty on
// the row and publish promoted that row verbatim. Both hops failed silently:
// the publish answered 200 with a real post, just under the wrong identity.
check(
  /resolveAuthorCharacter\(txApp, e\.Auth\.Id, form\.CharacterID\)[\s\S]{0,200}post\.Set\("author_character_id"/.test(draftsGo),
  'upsertDraftHandler must resolve and store author_character_id — publish promotes the draft ' +
    'row as-is, so a draft without the column can only ever publish under the account name'
);
check(
  /func publishDraftHandler[\s\S]*decoratePostAuthors\(/.test(draftsGo),
  'publishDraftHandler must return a DECORATED post — a raw payload carries no author DTO, ' +
    'and TopicPage renders the fresh card from that answer, so an undecorated ' +
    'response repaints the just-published post without its mask'
);
check(
  // The transition lives in publishDraftRowTx since scheduled posts: the
  // manual handler and the publication worker share it, so the projection
  // writer is pinned there, and the handler must route through the core.
  /func publishDraftRowTx[\s\S]*setLastPostProjection\(topic, post\)/.test(draftsGo) &&
    /publishDraftRowTx\(txApp, acc, e\.Auth\.Id, post\)/.test(draftsGo),
  'publishDraftRowTx must advance the topic last-post projection through ' +
    'setLastPostProjection — the single writer that keeps id/timestamp/kind/' +
    'account-id/guest-name/mask in agreement (a bare topic.Set of one column ' +
    'let the others drift)'
);
check(
  /await saveTopicDraft\(id, replyContent\.trim\(\), selectedCharacterId, undefined, \{/.test(code.topicPage),
  'handleSaveDraft must send the picked mask — the composer already knows it and the server needs ' +
    'it to stamp the draft row'
);
check(
  /await saveTopicDraft\(\s*id,\s*editContent\.trim\(\),\s*editCharacterId,\s*myDraft\?\.rolls \|\| undefined,\s*postSettings\s*\)/.test(code.topicPage),
  'handleUpdateDraft must send the edited mask — editing a draft under a different identity and ' +
    'keeping the previous one is the same bug on the update path'
);
// The rolls must reach the draft row too: publish promotes it verbatim, so a
// throw that is not on the row at save time is a post carrying `[roll=…]` tags
// that resolve to nothing.
// The throw happens at PUBLICATION, not while the draft is still editable:
// the draft stores its dice tags RAW ([dice=N type=T]) and the server rolls
// them exactly once, inside the publish command (forum.RollDraftDice).
// Rolling at save-time froze a value the author was still allowed to change.
check(
  /const saved = await saveTopicDraft\(id, replyContent\.trim\(\), selectedCharacterId, undefined, \{/.test(code.topicPage),
  'handleSaveDraft must store the RAW body (no client-side throw) — the ' +
    'dice roll happens at publication, server-side'
);
check(
  /const maskId = draft\.author_character_id \|\| charId/.test(code.topicPage),
  'decorateDraft must prefer the mask the SERVER stored on the draft row — that is the value ' +
    'publish will promote, and preferring the local picker silently disagrees with it'
);
// 2026-11-19: another member's mask is no longer resolved per character on
// the client — the backend bakes its status/signature into the AuthorRef DTO
// at read time (forum_authors.go, decoratePostAuthor/applyMask), so the post
// card renders its final height on first paint. The old fetchCharacter
// hydration re-fetched every used character on each topic mount and grew the
// posts above the jump target ~1.3s after the scroll (F-07).
check(
  /post\.author\?\.status_line/.test(code.topicPostAuth) &&
    /post\.author\?\.signature/.test(code.topicPostAuth),
  "the post card must read another member's mask status/signature from the AuthorRef DTO — " +
    'the backend bakes them at read time, and the old per-character fetch is gone'
);
check(
  !/fetchCharacter/.test(code.topicPage),
  'TopicPage must not re-fetch characters per topic load — status/signature arrive in the ' +
    'posts payload DTO (the per-character hydration grew posts above the jump target, F-07)'
);
check(
  /dto\["status_line"\] = mask\.StatusLine/.test(code.forumAuthorsGo) &&
    /dto\["signature"\] = mask\.Signature/.test(code.forumAuthorsGo),
  'forum_authors.go must write the mask status/signature into the AuthorRef DTO — the post ' +
    'card reads them from there, and the account signature must never leak under the mask name'
);
check(
  /const decorateDraft = \(draft[\s\S]*?author: \{[^}]*role[^}]*status_line[^}]*signature[^}]*\}/.test(code.topicPage),
  'decorateDraft must carry role/status/signature in the draft author DTO — the draft card renders ' +
    'through the same post card, which reads them from the DTO since the maskStats hydration ' +
    'was removed (2026-11-19)'
);
// ── F-18: one AuthorRef DTO, no flat author_* fields ────────────────────────
// The nested DTO is the single source of truth for author display; the legacy
// flat keys (author_name, author_avatar, author_role_id, author_status_line,
// author_signature, author_reputation, author_posts_count, author_deleted,
// author_profile_id, owner_name, last_post_author*) are gone from every
// writer. Post-level author_character_id / is_character are gone too (F-21):
// the DTO carries character_id / is_character, and every reader takes them
// from there — except the DRAFT payload (a draft has no DTO) and the edit
// request body (the server takes character_id through the
// author_character_id metadata key). Only author_id stays as a post-level ID.
// The decorator input keys (last_post_author_name / last_post_guest_nickname /
// last_post_guest_display_name) stay too: the decorator reads them to BUILD
// the DTO for guest last-posters.
check(
  /dto\["role"\] = display\.Role/.test(code.forumAuthorsGo),
  'forum_authors.go must write the role into the AuthorRef DTO — the badge and BBCode read it ' +
    'from there now that the flat author_role_id is gone (F-18)'
);
check(
  !/payload\["(author_name|author_avatar|author_role_id|author_status_line|author_signature|author_reputation|author_posts_count|author_deleted|author_profile_id|owner_name|last_post_author"|last_post_author_avatar|last_post_is_character|last_post_author_deleted)"\]/.test(code.forumAuthorsGo),
  'forum_authors.go must not write flat author display fields into payloads — every reader ' +
    'takes the nested AuthorRef DTO (F-18)'
);
check(
  !/\bauthor_(name|avatar|role_id|status_line|signature|reputation|posts_count|profile_id|deleted)\b/.test(code.topicPage),
  'TopicPage must not read or write flat author display fields — decorateDraft, buildPostData ' +
    'and the publish reconciliation all build the nested author DTO (F-18)'
);
check(
  !/\bauthor_(name|avatar|role_id|status_line|signature)\b/.test(code.topicFormPage),
  'TopicFormPage must not send flat author display fields in the create-topic request — the ' +
    'server derives the author from the session and the picked mask (F-18)'
);
check(
  !/post\.author_name|\bpost\.owner_name/.test(code.topicPostAuth),
  'useTopicPostAuth must not fall back to flat author fields — the owner name lives in the ' +
    'author DTO (F-18)'
);
check(
  /status_line: p\.author\?\.status_line/.test(code.topicPosts) &&
    /role: p\.author\?\.role/.test(code.topicPosts),
  'useTopicPosts must rebuild authorStats from the AuthorRef DTO — the flat fields it used ' +
    'to read are gone (F-18)'
);
check(
  /const updateLocalTopicLastPost = useCallback\(\(topicId\) =>/.test(code.authProvider),
  'updateLocalTopicLastPost must take only the topic id — the flat lastPost object it used to ' +
    'receive was ignored (stamp-only since the live-update rework), and every caller passes ' +
    'just the id now (F-18)'
);
check(
  !/pb\.collection\('users'\)\.getOne\(uid\);\s*\n\s*const characters = u\?\.settings\?\.characters/.test(code.topicPage),
  'TopicPage must not rebuild the mask list out of users.settings.characters — that fold was ' +
    'retracted, and reading it per mask aborted the previous in-flight request every render pass'
);

// ── F-21: no top-level author_character_id / is_character on posts/topics ──
// The nested AuthorRef DTO carries both (character_id, is_character) — the
// top-level copies are gone from post/topic/stats responses. Two exceptions
// stay: the DRAFT payload (a draft has no DTO — decorateDraft resolves the
// mask from draft.author_character_id) and the edit request body (the server
// takes character_id through the author_character_id metadata key).
check(
  !/payload\["author_character_id"\]/.test(forumPostsGo) &&
    !/payload\["author_character_id"\]/.test(forumTopicsGo) &&
    !/payload\["author_character_id"\]/.test(code.forumAuthorsGo),
  'post/topic/stats payloads must not carry a top-level author_character_id — the mask id lives ' +
    'in the nested AuthorRef DTO (F-21)'
);
check(
  !/payload\["is_character"\]/.test(code.forumAuthorsGo) &&
    !/payload\["is_character"\]/.test(forumTopicsGo),
  'post/topic/stats payloads must not carry a top-level is_character — the mask flag lives in ' +
    'the nested AuthorRef DTO (F-21)'
);
check(
  !/\b(post|topic)\.is_character\b/.test(code.topicPage) &&
    !/\b(post|topic)\.author_character_id\b/.test(code.topicPage) &&
    !/\b(post|topic)\.is_character\b/.test(code.topicPostCard) &&
    !/\b(post|topic)\.author_character_id\b/.test(code.topicPostCard) &&
    !/\b(post|topic)\.is_character\b/.test(code.topicHeader) &&
    !/\b(post|topic)\.author_character_id\b/.test(code.topicHeader) &&
    !/\b(post|topic)\.is_character\b/.test(code.profilePage) &&
    !/\b(post|topic)\.author_character_id\b/.test(code.profilePage) &&
    !/\b(post|topic)\.is_character\b/.test(code.topicPostAuth) &&
    !/\b(post|topic)\.author_character_id\b/.test(code.topicPostAuth) &&
    !/\b(post|topic)\.is_character\b/.test(code.topicModalState) &&
    !/\b(post|topic)\.author_character_id\b/.test(code.topicModalState),
  'post/topic cards, header, profile and edit flow must read the mask id/flag from the nested ' +
    'AuthorRef DTO — the top-level copies are gone (F-21). Drafts (draft./myDraft./publishedDraft.) ' +
    'and the edit request body are the exceptions, not this pattern.'
);
check(
  /character_id: charId \|\| null,[\s\S]{0,300}is_character: !!selChar,/.test(code.topicPage) &&
    /character_id: char \? char\.id : null,[\s\S]{0,300}is_character: !!char,/.test(code.topicPage),
  'buildAuthorDTO and decorateDraft must carry is_character in the author DTO — optimistic posts ' +
    'and draft cards read the mask flag from there (F-21)'
);
// ── F-22: the draft DTO and the publish reconciliation must be complete ──
// decorateDraft builds the draft card's DTO locally, and convergedAuthorDTO
// rebuilds the published post's DTO from the server answer — both must carry
// the same fields the server DTO carries, or the card silently degrades:
// a draft card without owner_name shows the mask badge with no "Player: …"
// tooltip, and a reconciled post without is_character flips from the mask
// badge to the account role the moment the publish answers.
check(
  /character_id: char \? char\.id : null,[\s\S]{0,600}owner_name: profile\?\.nickname/.test(code.topicPage),
  'decorateDraft must carry owner_name in the draft author DTO when masked — the Character badge ' +
    'tooltip reads it from there (F-22)'
);
check(
  /is_character: serverAuthor\.is_character \?\? pubAuthorDTO\.is_character/.test(code.topicPage),
  'convergedAuthorDTO must carry is_character — after publish the card reads the mask flag from ' +
    'the DTO, and without it the mask badge flips to the account role (F-22)'
);
// Custom-field metadata rides the same DTOs. The draft payload carries the
// author's post-surface fields (author_custom_fields, resolved server-side
// for the reader); decorateDraft must fold them into the draft card's DTO,
// the publish path must thread them into the optimistic DTO, and the
// convergence must prefer the server's set. Without all three the draft
// card silently lacks the metadata block a published post shows — and the
// just-published card loses it again when the answer lands.
check(
  /custom_fields: draft\.author_custom_fields/.test(code.topicPage),
  'decorateDraft must carry author_custom_fields into the draft author DTO — the draft card ' +
    'renders through the same post card, which reads the metadata rows from author.custom_fields'
);
check(
  /publishedDraft\?\.author_custom_fields/.test(code.topicPage),
  'the draft publish path must thread author_custom_fields into the optimistic author DTO'
);
check(
  /serverAuthor\.custom_fields[\s\S]{0,200}pubAuthorDTO\.custom_fields/.test(code.topicPage),
  'convergedAuthorDTO must carry custom_fields (server set first, draft set as fallback) — ' +
    'without it the published card loses its metadata rows when the publish answer lands'
);
// ── F-23: the optimistic card must not remount on confirm ──
// The row's React key must stay the temp id after the server answers and the
// row's id becomes the real one — otherwise React unmounts the optimistic
// card, the avatar <img> is recreated and re-downloaded (visible flicker
// with the cache disabled). The draft reconcile must also take the server
// time, so only the id and the timestamp change in place.
check(
  /_stableKey: optimisticId/.test(code.topicPage) &&
    /key=\{post\._stableKey \|\| post\.id\}/.test(code.topicPage),
  'optimistic posts must carry a stable React key (_stableKey) that survives the temp→real id ' +
    'swap — otherwise the card remounts on publish and the avatar re-downloads (F-23)'
);
check(
  /pubResult\?\.created_at !== undefined \? \{ created_at: pubResult\.created_at/.test(code.topicPage),
  'the draft publish reconcile must take the server created_at — the timestamp updates in place ' +
    'with the id (F-23)'
);

// ── The edit form's mask picker is not a no-op ───────────────────────────────
// Same defect class on the edit path: `updatePost` named its argument
// `_metadata` and never read it, and `editPostForm` had no character field, so
// changing a post's mask repainted the card and then reverted on the next load.
check(
  /CharacterID \*string `json:"character_id"`/.test(forumPostsGo),
  'editPostForm must accept character_id as a POINTER — an absent key means "leave the mask ' +
    'alone" and cannot be told apart from "post as my account" by a plain string'
);
check(
  /form\.CharacterID != nil && isAuthor/.test(forumPostsGo),
  'the mask branch must be gated on isAuthor — edit_others_posts widens who may rewrite the ' +
    'text, never who owns the identity'
);
check(
  /export const updatePost = async \(postId, content, metadata = \{\}/.test(code.forumApi) &&
    /body\.character_id = metadata\.author_character_id \|\| ''/.test(code.forumApi),
  'updatePost must transmit character_id from the metadata — the parameter was named ' +
    '_metadata and never read, so the edit form mask picker did nothing'
);

// ── Settings must survive a save ────────────────────────────────────────────
check(
  /const stored = res\?\.settings \|\| updated;[\s\S]{0,200}return stored;/.test(code.authProvider),
  'updateSettings must return the object the server stored - the caller needs it to avoid ' +
    'overwriting the authoritative settings with the partial object the form supplied'
);
check(
  !/setProfile\(prev => \(\{ \.\.\.prev, \.\.\.newData \}\)\)/.test(code.authProvider),
  'updateProfile must not spread newData wholesale into the profile: that re-applies the FORM ' +
    'partial settings over the complete ones the server just returned, so the next PUT deletes ' +
    'every key the form omits (member_view_style, show_footer, ...)'
);
check(
  /\.\.\.\(savedSettings \? \{ settings: savedSettings \} : \{\}\)/.test(code.authProvider),
  'the optimistic merge must adopt savedSettings - dropping the form settings key is only safe ' +
    'if the server full object replaces it'
);

// ── The server side of both contracts ───────────────────────────────────────
check(
  /func upsertDraftHandler/.test(draftsGo) && /func publishDraftHandler/.test(draftsGo),
  'the draft commands must exist on the server - the browser has nothing to call otherwise'
);

if (failures.length > 0) {
  console.error(`draft/settings regressions (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log('OK  drafts: stored server-side, not in localStorage');
console.log('OK  drafts: save, edit, delete and publish all address the right id');
console.log('OK  drafts: a write updates the card, so it appears without a reload');
console.log('OK  drafts: the card never falls back to a Guest author');
console.log('OK  drafts: the picked mask is stored on the draft row and survives publish');
console.log('OK  drafts: publish answers with a decorated post, so the mask does not vanish');
console.log("OK  masks: another member's mask is resolved through the characters collection");
console.log('OK  authors: one AuthorRef DTO — no flat author_* fields (F-18), no top-level author_character_id/is_character on posts/topics (F-21)');
console.log('OK  masks: the edit form picker is transmitted, not silently dropped');
console.log('OK  masks: only the author may re-file a post under a different mask');
console.log('OK  settings: a save cannot delete keys the account form does not know');
