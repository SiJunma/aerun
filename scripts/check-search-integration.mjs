// Sprint 6 integration gate (PLAN_SEARCH_PAGE_SPRINTS.md): /search route,
// navbar link for guests and members, search-in-topic button, deep-link
// highlight wiring, profile mode switch — and no forbidden patterns in
// the new files.

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const failures = [];
const must = (cond, message) => { if (!cond) failures.push(message); };

const app = read('src/App.jsx');
must(app.includes('path="/search"'), 'App.jsx must register the /search route');
must(app.includes('SearchPage'), 'App.jsx must import SearchPage');

const navbar = read('src/components/layout/Navbar.jsx');
must(navbar.includes('to="/search"'), 'Navbar must link to /search');
must(navbar.includes("t('nav.search'"), 'Navbar search link must be localized');
must(navbar.includes('setExpanded(false)'), 'Navbar search link must collapse the mobile menu');

const actions = read('src/components/topic/TopicActionsBar.jsx');
must(actions.includes('search_in_topic'), 'TopicActionsBar must carry the search-in-topic button');
must(actions.includes('/search?topic_id='), 'search-in-topic must navigate to /search?topic_id=…');

const topicPage = read('src/pages/TopicPage.jsx');
must(topicPage.includes("searchParams.get('highlight')"), 'TopicPage must read the highlight param');
must(topicPage.includes('isSearchTarget'), 'TopicPage must pass the search-target flag to cards');

const card = read('src/components/topic/TopicPostCard.jsx');
const result = read('src/components/search/SearchPostCard.jsx');
must(result.includes('__html: item.highlighted_title') && result.includes('{item.topic_title}') &&
  !result.includes('item.highlighted_title || item.topic_title'),
  'SearchPostCard must render the plain topic title as React text when no highlight is available');
must(card.includes('topic-post--search-target'), 'TopicPostCard must apply the search-target class');
must(card.includes('search-highlight'), 'TopicPostCard must mark query terms');

const topicViewCss = read('src/styles/topic-view.css');
must(topicViewCss.includes('.topic-post--search-target'), 'topic-view.css must style the search target');
must(topicViewCss.includes('searchTargetFade'), 'topic-view.css must define the target fade animation');
must(topicViewCss.includes('var(--search-target-pulse-border)'), 'target styling must use the pulse token');

const profileTab = read('src/components/profile/preview/tabs/ProfilePostsTab.jsx');
must(profileTab.includes('author_posts_tab') && profileTab.includes('author_topics_tab'),
  'ProfilePostsTab must offer the posts/topics mode switch');
must(profileTab.includes('searchForum'), 'ProfilePostsTab topics mode must read through the search API');
must(profileTab.includes("as: 'topics'"), 'ProfilePostsTab topics mode must request as=topics');

const dict = read('src/i18n/dictionary.js');
for (const key of ['search:', 'search_in_topic', 'author_posts_tab', 'author_topics_tab', 'results_posts']) {
  must(dict.includes(key), `dictionary.js is missing ${key}`);
}

// No forbidden patterns in the search-owned files (the theming gate owns
// the fine-grained rules; this is the integration-level tripwire).
for (const rel of [
  'src/pages/SearchPage.jsx',
  'src/components/search/SearchForm.jsx',
  'src/components/search/SearchHistoryChips.jsx',
  'src/components/search/SearchPostCard.jsx',
  'src/components/search/SearchResultsHeader.jsx',
  'src/api/search.js',
  'src/utils/searchHistory.js',
]) {
  must(existsSync(join(root, rel)), `${rel} is missing`);
  if (!existsSync(join(root, rel))) continue;
  const src = read(rel);
  must(!/style=\{\{/.test(src), `${rel} must not use inline styles`);
  must(!/from\s+['"]react-bootstrap['"]/.test(src), `${rel} must not import react-bootstrap`);
}

if (failures.length > 0) {
  console.error(`search integration contract (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('OK  search integration contract: route, navbar, in-topic search, deep-link, profile switch');
