import React from 'react';
import { TopicPostCard } from '../../../components/topic/TopicPostCard';
import { TOPICS } from '../fixtures/topics';
import { buildBbcodePosts, buildHidePost, buildMegaPost } from '../fixtures/bbcodePosts';

// S2 showcase stories. Every story renders a fixture post inside the REAL
// TopicPostCard — never a bare <BBCode> — because the card is the themed
// surface a designer is checking (plan S2). Handlers are noop/report-only;
// the mock environment from SandboxProviders carries the viewer identity.

const noop = () => {};
const NOOP_HANDLERS = {
  onQuote: noop,
  onStartEdit: noop,
  onDeletePost: noop,
  onPublishDraft: noop,
  onShowVoters: noop,
  onShowVoteInfo: noop,
  onQuoteAuthor: noop,
  onOpenDm: noop,
  onOpenRepVote: noop,
  onToggleReaction: noop,
};

const renderPostCard = (env, post, extra = {}) => (
  <TopicPostCard
    post={post}
    postNumber={2}
    topic={TOPICS.pinned}
    topicId={TOPICS.pinned.id}
    user={env.user}
    profile={env.profile}
    settings={env.settings}
    hasPermission={env.hasPermission}
    PERMISSIONS={env.PERMISSIONS}
    authorStats={{}}
    getLiveAuthorStatus={noop}
    {...NOOP_HANDLERS}
    lang={env.lang}
    t={env.t}
    showToast={env.showToast}
    {...extra}
  />
);

export const BbcodePostStory = ({ fixtureKey }) => (controlValues, env) => {
  const post = buildBbcodePosts(env.lang || 'ru')[fixtureKey];
  if (!post) return null;
  return renderPostCard(env, post);
};

// Media story: the parser ALWAYS builds a real <iframe> for [youtube]
// (BBCode.jsx case 'youtube'), which would load the external player —
// the brief says the fixture shows the .bbcode-media-wrapper without
// loading it. A dedicated component instance owns the effect (story render
// functions are called from one outlet component, so hooks may not live in
// them — the outlet would trip the Rules of Hooks on story switch).
const MediaPostCard = ({ env }) => {
  const rootRef = React.useRef(null);
  const [patched, setPatched] = React.useState(false);

  // The parser's [youtube] iframe starts loading the moment React inserts
  // it into the canvas document — post-mount cleanup is already too late
  // (the request fires). So install the block BEFORE the card mounts:
  // patch the canvas window's HTMLIFrameElement src setter to swap any
  // youtube embed URL for about:blank, mount the card, and restore the
  // original setter on unmount. Only this story does it.
  React.useLayoutEffect(() => {
    const root = rootRef.current;
    const view = root?.ownerDocument?.defaultView;
    const proto = view?.HTMLIFrameElement?.prototype;
    if (!proto) {
      setPatched(true);
      return undefined;
    }
    const original = Object.getOwnPropertyDescriptor(proto, 'src');
    if (!original?.set) {
      setPatched(true);
      return undefined;
    }
    const originalSetAttribute = proto.setAttribute;
    Object.defineProperty(proto, 'src', {
      configurable: true,
      enumerable: original.enumerable,
      get: original.get,
      set(value) {
        const url = String(value || '');
        if (/youtube\.com\/embed\//.test(url)) {
          this.setAttribute('data-sbx-neutralized', 'youtube');
          original.set.call(this, 'about:blank');
          return;
        }
        original.set.call(this, value);
      },
    });
    // React writes attributes via setAttribute, not the src property —
    // intercept that path too, for iframe elements only.
    proto.setAttribute = function patchedSetAttribute(name, value) {
      if (
        String(name).toLowerCase() === 'src'
        && /youtube\.com\/embed\//.test(String(value || ''))
      ) {
        this.setAttribute('data-sbx-neutralized', 'youtube');
        return originalSetAttribute.call(this, 'src', 'about:blank');
      }
      return originalSetAttribute.apply(this, arguments);
    };
    setPatched(true);
    return () => {
      Object.defineProperty(proto, 'src', original);
      delete proto.setAttribute;
    };
  }, []);

  const post = buildBbcodePosts(env.lang || 'ru').media;

  return (
    <div ref={rootRef}>
      {patched ? renderPostCard(env, post) : null}
    </div>
  );
};

export const MediaStory = (controlValues, env) => <MediaPostCard env={env} />;

// Hide story: bare [hide] opens for bypass rights / the author; [hide=25]
// opens at the control's viewer post count; the addressed form opens for
// the fixture player uid. [hide_secured] always stays a placeholder (the
// server strips its content). All switching comes from the mock
// role/status toolbar + the viewerPosts control — no new global switch.
export const HideStory = (controlValues, env) => {
  const post = buildHidePost(env.lang || 'ru');
  return renderPostCard(env, post);
};

// Mega showcase: every parser tag family in one post (hide/media/html live
// in their own stories — see fixtures/bbcodePosts.js).
export const MegaStory = (controlValues, env) => {
  const post = buildMegaPost(env.lang || 'ru');
  return renderPostCard(env, post);
};

// Dice story: control flips topic.forbid_dice, which TopicPostCard passes
// to BBCode as disableDice — the raw [dice=20] tag shows. Default off:
// pending chip + recorded [roll] values through the post's rolls map.
export const DiceStory = (controlValues, env) => {
  const post = buildBbcodePosts(env.lang || 'ru').dice;
  const topic = {
    ...TOPICS.pinned,
    forbid_dice: Boolean(controlValues.disableDice),
  };
  return renderPostCard(env, post, { topic });
};
