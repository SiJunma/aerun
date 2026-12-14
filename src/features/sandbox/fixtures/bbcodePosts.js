import { USERS } from './users';
import { LOCAL_SMILE_ASSETS } from './assets';

// BBCode showcase fixtures (S2).
//
// Post shape mirrors normalizePost (src/api/forum.js) after the server's
// AuthorRef projection: flat wire fields plus an `author` object. No invented
// fields. Content is the REAL parser syntax from src/components/common/
// BBCode.jsx (supportedTags read before writing these fixtures).
//
// Bilingual rule (brief): fixture text exists in both languages where the
// story depends on language. Builders take `lang` and pick `en`/`ru` — the
// story outlet re-renders on mock-lang switch, so the same story shows the
// matching text. Tag coverage (check-sandbox-bbcode-coverage) scans the
// string literals of this file, so both languages keep every tag.

const pick = (lang, pair) => (lang === 'en' ? pair.en : pair.ru);

const makePost = ({ id, content, author = USERS.player, rolls = null }) => ({
  id,
  topic_id: 'sbx-topic-bbcode',
  content,
  guest_nickname: '',
  created_at: '2026-12-05T12:00:00.000Z',
  updated_at: '2026-12-05T12:00:00.000Z',
  edited_at: null,
  editor_id: null,
  hide_edited_note: false,
  hide_char_count_chip: false,
  is_draft: false,
  karma: 0,
  reputation_votes_count: 0,
  my_vote: null,
  rolls,
  reactions: [],
  author: {
    kind: 'account',
    user_id: author.id,
    display_name: author.nickname,
    avatar_url: author.avatar_url,
    is_character: false,
    posts_count: author.post_count,
    reputation: author.reputation,
    role: author.role,
  },
});

// Self-closing [roll=…] chips resolve their value from the post's `rolls`
// map (BBCode.jsx case 'roll'), so the dice fixture ships real rolls.
const DICE_ROLLS = {
  'sbx-roll-1': { value: 14, sides: 20, type: null },
  'sbx-roll-2': { value: 7, sides: 20, type: 'master' },
};

const LONG_CODE_LINE = 'const-chain = functionA(functionB(functionC(configuration.engine.resolve(nested.path).withoutSpaces))';

export const buildBbcodePosts = (lang = 'ru') => {
  const t = (pair) => pick(lang, pair);

  return {
    // Typography family: inline emphasis, strike variants, sup/sub, color,
    // size, abbr hint, self-closing [hr].
    typography: makePost({
      id: 'sbx-bbcode-typography',
      content: [
        t({
          en: '[b]Bold words[/b], [i]italic words[/i], [u]underlined words[/u], [s]one strike[/s], [strike]another strike[/strike] and [del]deleted text[/del].',
          ru: '[b]Жирное слово[/b], [i]курсивное слово[/i], [u]подчёркнутое слово[/u], [s]одно зачёркивание[/s], [strike]другое зачёркивание[/strike] и [del]удалённый текст[/del].',
        }),
        t({
          en: 'Water is H[sub]2[/sub]O, the 2[sup]nd[/sup] bell rings, [color=#e63946]a crimson accent[/color] and a [size=22]larger inscription[/size].',
          ru: 'Вода — это H[sub]2[/sub]O, второй колокол звонит со степенью 2[sup]nd[/sup], [color=#e63946]алый акцент[/color] и [size=22]крупная надпись[/size].',
        }),
        t({
          en: '[abbr=The Old Citadel of the Silver Spire]Citadel[/abbr] stands above the harbor. [hr] After the line, the road resumes.',
          ru: '[abbr=Старая цитадель Серебряного шпиля]Цитадель[/abbr] стоит над гаванью. [hr] После линии дорога продолжается.',
        }),
      ].join('\n'),
    }),

    // Alignment family: editor-style [align=…] plus the legacy wrappers.
    align: makePost({
      id: 'sbx-bbcode-align',
      author: USERS.moderator,
      content: [
        t({ en: '[align=left]Aligned left — the road west.[/align]', ru: '[align=left]Выравнивание по левому краю — дорога на запад.[/align]' }),
        t({ en: '[align=center]Aligned center — the square.[/align]', ru: '[align=center]Выравнивание по центру — площадь.[/align]' }),
        t({ en: '[align=right]Aligned right — the east gate.[/align]', ru: '[align=right]Выравнивание по правому краю — восточные ворота.[/align]' }),
        t({ en: '[align=justify]Justified text stretches evenly between both margins, like a column in an old charter.[/align]', ru: '[align=justify]Текст по ширине тянется равномерно между полями, как колонка в старом уставе.[/align]' }),
        t({ en: '[left]Legacy left.[/left] [center]Legacy center.[/center] [right]Legacy right.[/right] [justify]Legacy justify.[/justify]', ru: '[left]Старый левый.[/left] [center]Старый центр.[/center] [right]Старый правый.[/right] [justify]Старый по ширине.[/justify]' }),
      ].join('\n'),
    }),

    // Quotes: plain, named, post-anchored (click must not leave the sandbox,
    // the canvas intercepts link clicks), and three nesting levels.
    quotes: makePost({
      id: 'sbx-bbcode-quotes',
      content: [
        '[quote]' + t({ en: 'An unsigned note pinned to the board.', ru: 'Безымянная записка, приколотая к доске.' }) + '[/quote]',
        '[quote=' + USERS.moderator.nickname + ']' + t({ en: 'The watch changes at midnight.', ru: 'Смена караула — в полночь.' }) + '[/quote]',
        '[quote=#p' + 'sbx-post-1' + ',t' + 'sbx-topic-pinned' + ',' + USERS.player.nickname + ']' + t({ en: 'The opening post of the solstice chronicle.', ru: 'Первый пост хроники солнцестояния.' }) + '[/quote]',
        '[quote=' + t({ en: 'Outer voice', ru: 'Внешний голос' }) + ']' + t({ en: 'outer words', ru: 'внешние слова' }) + '\n[quote=' + t({ en: 'Middle voice', ru: 'Средний голос' }) + ']' + t({ en: 'middle words', ru: 'средние слова' }) + '\n[quote=' + t({ en: 'Inner voice', ru: 'Внутренний голос' }) + ']' + t({ en: 'innermost words', ru: 'самые внутренние слова' }) + '[/quote]\n[/quote]\n[/quote]',
      ].join('\n'),
    }),

    code: makePost({
      id: 'sbx-bbcode-code',
      content: [
        '[code]// ' + t({ en: 'short block first', ru: 'короткий блок сначала' }) + '\nconst bell = tower.ringAtMidnight();[/code]',
        '[code]' + LONG_CODE_LINE + '[/code]',
      ].join('\n'),
    }),

    spoilers: makePost({
      id: 'sbx-bbcode-spoilers',
      content: [
        '[spoiler]' + t({ en: 'A sealed compartment behind the third shelf.', ru: 'Запечатанный отсек за третьей полкой.' }) + '[/spoiler]',
        '[spoiler=' + t({ en: 'The harbour bell', ru: 'Гаванний колокол' }) + ']' + t({ en: 'It rings only for ships that never dock.', ru: 'Он звонит только для кораблей, что никогда не причаливают.' }) + '[/spoiler]',
        '[spoiler=[b]' + t({ en: 'Bold title', ru: 'Жирный заголовок' }) + '[/b]]' + t({ en: 'Inline markup inside the spoiler title renders too.', ru: 'Разметка внутри заголовка спойлера тоже рендерится.' }) + '[/spoiler]',
      ].join('\n'),
    }),

    columns: makePost({
      id: 'sbx-bbcode-columns',
      content: [
        '[columns=2,768][col]' + t({ en: 'Left column text.', ru: 'Текст левой колонки.' }) + '[/col][col]' + t({ en: 'Right column text.', ru: 'Текст правой колонки.' }) + '[/col][/columns]',
        '[columns stack=768][col]' + t({ en: 'Named stack, first.', ru: 'Именованный стек, первый.' }) + '[/col][col]' + t({ en: 'Named stack, second.', ru: 'Именованный стек, второй.' }) + '[/col][/columns]',
        '[columns=2,768][col=30]' + t({ en: 'Narrow column (30%).', ru: 'Узкая колонка (30%).' }) + '[/col][col]' + t({ en: 'Wide remainder.', ru: 'Широкий остаток.' }) + '[/col][/columns]',
      ].join('\n'),
    }),

    lists: makePost({
      id: 'sbx-bbcode-lists',
      content: [
        '[list]\n[*]' + t({ en: 'Rope and grappling hook', ru: 'Верёвка и крюк-кошка' }) + '\n[*]' + t({ en: 'Lantern with spare oil', ru: 'Фонарь с запасным маслом' }) + '\n[*]' + t({ en: 'Map of the under-passages', ru: 'Карта подземных ходов' }) + '\n[/list]',
        '[list=1]\n[*]' + t({ en: 'Cross the yard at the bell.', ru: 'Пересечь двор по колоколу.' }) + '\n[*]' + t({ en: 'Take the service stair down.', ru: 'Спуститься по служебной лестнице.' }) + '\n[*]' + t({ en: 'Knock twice, wait for the third.', ru: 'Постучать дважды, ждать третьего стука.' }) + '\n[/list]',
      ].join('\n'),
    }),

    // Tables: editor positional form ([table=layout,width,border]) with
    // td width/bgcolor params, plus the no-borders flag.
    table: makePost({
      id: 'sbx-bbcode-table',
      author: USERS.admin,
      content: [
        '[table=auto,100%,#8a6d2f][tr][td width=40%][b]' + t({ en: 'Watch', ru: 'Караул' }) + '[/b][/td][td bgcolor=#22304a]' + t({ en: 'Gate', ru: 'Ворота' }) + '[/td][/tr][tr][td]' + t({ en: 'Midnight', ru: 'Полночь' }) + '[/td][td]' + t({ en: 'Closed', ru: 'Закрыто' }) + '[/td][/tr][/table]',
        '[table=noborders][tr][td]' + t({ en: 'Left cell', ru: 'Левая ячейка' }) + '[/td][td]' + t({ en: 'Right cell', ru: 'Правая ячейка' }) + '[/td][/tr][/table]',
        // Bootstrap-era table classes in [html] (Sprint J parity pin):
        // the owner hand-writes responsive tables with
        // `table table-striped table-bordered table-hover` inside a
        // `table-responsive` wrapper, plus the compact `table-sm`
        // variant. The class attribute survives the sanitiser
        // (BBCode.jsx ALLOWED_ATTRS), so these classes are styled by the
        // project's own .bbcode-content rules (index.css) since
        // Bootstrap left.
        '[html]<div class="table-responsive"><table class="table table-striped table-bordered table-hover">' +
        '<thead><tr><th>' + t({ en: 'Watch', ru: 'Караул' }) + '</th><th>' + t({ en: 'Gate', ru: 'Ворота' }) + '</th></tr></thead>' +
        '<tbody><tr><td>' + t({ en: 'Midnight', ru: 'Полночь' }) + '</td><td>' + t({ en: 'Closed', ru: 'Закрыто' }) + '</td></tr>' +
        '<tr><td>' + t({ en: 'Dawn', ru: 'Рассвет' }) + '</td><td>' + t({ en: 'Open', ru: 'Открыто' }) + '</td></tr></tbody></table></div>' +
        '<div class="table-responsive"><table class="table table-sm"><tbody><tr><td>' +
        t({ en: 'Compact row', ru: 'Компактная строка' }) + '</td><td>' + t({ en: 'Note', ru: 'Заметка' }) +
        '</td></tr></tbody></table></div>[/html]',
      ].join('\n'),
    }),

    // Media: link, [img] local asset (plain + width=), video/youtube/media
    // wrappers. The .mp4 path is local; the youtube <iframe> src is
    // neutralised by the story component so no external player loads.
    media: makePost({
      id: 'sbx-bbcode-media',
      content: [
        '[url=' + LOCAL_SMILE_ASSETS.happy + ']' + t({ en: 'A local link target', ru: 'Локальная ссылка' }) + '[/url]',
        '[img]' + LOCAL_SMILE_ASSETS.happy + '[/img]',
        '[img width=180px]' + LOCAL_SMILE_ASSETS.cool + '[/img]',
        '[video]/sbx-media/clip.mp4[/video]',
        '[youtube]https://www.youtube.com/watch?v=dQw4w9WgXcQ[/youtube]',
        '[media]/sbx-media/clip.mp4[/media]',
      ].join('\n'),
    }),

    // Smiles: fixture shortcodes auto-wrapped by the parser plus the
    // explicit [smile]…[/smile] form.
    smiles: makePost({
      id: 'sbx-bbcode-smiles',
      content: t({
        en: 'A cheerful arrival :dragon: and an explicit tag [smile]:cool:[/smile] side by side.',
        ru: 'Весёлое прибытие :dragon: и явный тег [smile]:cool:[/smile] рядом.',
      }),
    }),

    // Dice: self-closing [dice=20] pending chip + [roll=…] resolved values
    // (incl. a master roll) via this post's `rolls` map.
    dice: makePost({
      id: 'sbx-bbcode-dice',
      rolls: DICE_ROLLS,
      content: '[dice=20] ' + t({ en: 'A pending throw, then the recorded results:', ru: 'Незавершённый бросок, затем записанные результаты:' }) + '\n[roll=sbx-roll-1 value=14 sides=20]\n[roll=sbx-roll-2 value=7 sides=20 type=master]',
    }),

    // [html]: author is the player (non-admin), so the strict whitelist
    // sanitiser path renders — script/form markup is dropped, safe
    // presentational markup survives.
    html: makePost({
      id: 'sbx-bbcode-html',
      content:
        '[html]<p>' +
        t({ en: 'Whitelisted paragraph with ', ru: 'Блок из белого списка с ' }) +
        '<b>' + t({ en: 'bold', ru: 'жирным' }) + '</b>' +
        t({ en: ' markup.', ru: ' в разметке.' }) +
        '</p><script>alert(1)</script><form><input></form>[/html]',
    }),
  };
};

// Hidden-text story pair (S2). One post, four parser forms:
// bare [hide] (bypass/author only), threshold [hide=25], addressed
// [hide=@<uid> nick=…], and [hide_secured] which the client ALWAYS renders
// as a placeholder — the server strips its content, so no client fixture
// content exists for it. Visibility switches with the mock role/status and
// the per-story postcount control (SandboxProviders profile override).
export const buildHidePost = (lang = 'ru') => {
  const t = (pair) => pick(lang, pair);
  // Author is the moderator fixture, NOT the default player viewer: a
  // player viewer then sees the placeholder face (no bypass, not the
  // author), while staff roles see containers via BYPASS_HIDE_TAGS.
  return makePost({
    id: 'sbx-bbcode-hide',
    author: USERS.moderator,
    content: [
      '[hide]' + t({ en: 'Bare hide content: staff and the author see this.', ru: 'Содержимое [hide]: видит персонал и автор.' }) + '[/hide]',
      '[hide=25]' + t({ en: 'Threshold hide: visible at 25+ viewer posts.', ru: 'Пороговый hide: виден при 25+ постах зрителя.' }) + '[/hide]',
      '[hide=@' + USERS.player.id + ' nick=' + USERS.player.nickname + ']' + t({ en: 'Addressed hide: only the named member sees this.', ru: 'Адресный hide: видит только названный участник.' }) + '[/hide]',
      '[hide_secured]' + t({ en: 'Secured content the server strips before render.', ru: 'Защищённое содержимое, которое сервер вырезает до рендера.' }) + '[/hide_secured]',
    ].join('\n'),
  });
};

// Mega-showcase: one post with every parser tag at once — spacing conflicts
// and collapse are visible in a single card. Media/hide/html live in their
// own stories so the showcase stays readable at any role.
export const buildMegaPost = (lang = 'ru') => {
  const t = (pair) => pick(lang, pair);
  return makePost({
    id: 'sbx-bbcode-mega',
    rolls: DICE_ROLLS,
    content: [
      '[b]' + t({ en: 'Mega showcase', ru: 'Мега-витрина' }) + '[/b]: [i]i[/i] [u]u[/u] [s]s[/s] [strike]strike[/strike] [del]del[/del] [sup]sup[/sup] [sub]sub[/sub] [color=#2a9d8f]color[/color] [size=18]size[/size] [abbr=' + t({ en: 'Abbreviation hint', ru: 'Подсказка аббревиатуры' }) + ']abbr[/abbr]',
      '[align=center]' + t({ en: 'centered line', ru: 'строка по центру' }) + '[/align]',
      '[quote]' + t({ en: 'a quote', ru: 'цитата' }) + '[/quote]',
      '[code]code(line) without spaces or breaks worth scrolling[/code]',
      '[spoiler=' + t({ en: 'spoiler', ru: 'спойлер' }) + ']' + t({ en: 'spoiler body', ru: 'тело спойлера' }) + '[/spoiler]',
      '[columns=2,768][col]' + t({ en: 'column one', ru: 'первая колонка' }) + '[/col][col=30]' + t({ en: 'column two at 30%', ru: 'вторая колонка на 30%' }) + '[/col][/columns]',
      '[list][*]' + t({ en: 'bullet', ru: 'маркер' }) + '[/list] [list=1][*]' + t({ en: 'numbered', ru: 'нумерованный' }) + '[/list]',
      '[table][tr][td]' + t({ en: 'cell', ru: 'ячейка' }) + '[/td][/tr][/table]',
      '[url=/]' + t({ en: 'link', ru: 'ссылка' }) + '[/url] [img]' + LOCAL_SMILE_ASSETS.happy + '[/img] [smile]:hi:[/smile] :cry:',
      '[dice=20] [roll=sbx-roll-1 value=14 sides=20]',
      '[hr]',
      '[html]<p>' + t({ en: 'Whitelisted ', ru: 'Из белого списка ' }) + '<b>' + t({ en: 'bold', ru: 'жирное' }) + '</b>' + t({ en: ' inside the showcase.', ru: ' внутри витрины.' }) + '</p>[/html]',
      t({ en: 'After the rule, the showcase ends. Hide blocks live in their own story.', ru: 'После линии витрина заканчивается. Блоки hide живут в своей истории.' }),
    ].join('\n'),
  });
};
