// S8 entity hook: TopicPostCard must carry the AUTHOR's account role on
// the post article so a theme can style e.g. admin posts differently.
// Pins: the attribute exists, its value comes from the author data
// (profile/authorStats/post.author), masks inherit the account role and
// a guest post (no author id) reads "guest".
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/components/topic/TopicPostCard.jsx', import.meta.url), 'utf8');
const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };

check(/data-user-role=\{authorRole\}/.test(src), 'TopicPostCard article must carry data-user-role={authorRole}');
check(/const authorRole = authorId/.test(src), 'authorRole must be derived from the author id');
check(/authorData\?\.role/.test(src), 'authorRole must read the authorStats/profile role first');
check(/post\.author\?\.role/.test(src), 'authorRole must fall back to post.author.role');
check(/: 'guest'/.test(src), 'a guest post (no author id) must read data-user-role="guest"');
check(/data-post-id=\{post\.id\}/.test(src), 'the post article must keep data-post-id (its sibling entity hook)');
check(!/data-user-role=\{[^}]*profile\?\.role[^}]*\}/.test(src.replace(/const authorRole[\s\S]*?;\n/, '')), 'data-user-role must never read the VIEWER profile role directly');

if (failures.length > 0) {
  console.error('topic-post role hook FAILED:');
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('OK  topic-post role hook: data-user-role carries the author account role (guest for guests, masks inherit account)');
