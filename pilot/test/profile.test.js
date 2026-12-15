import assert from 'node:assert/strict';
import { test } from 'node:test';
import { profileClaims } from '../auth.js';
import { localized } from '../i18n.js';
import { accountAdminPage, renderProject, homePage, profilePage, searchPage } from '../ui.js';

test('profile claims allow only bounded optional display fields', () => {
  assert.deepEqual(profileClaims({
    given_name: ' Ada ', name: 'Ada Example', preferred_username: 'ada',
    email: 'ignored@example.invalid', sub: 'ignored',
  }), { given_name: 'Ada', name: 'Ada Example', preferred_username: 'ada' });
  assert.deepEqual(profileClaims({
    given_name: 'x'.repeat(121), name: 'Ada\u0000Example', preferred_username: 42,
  }), { given_name: null, name: null, preferred_username: null });
});

test('authenticated navigation prefers the short name and escapes display fields', () => {
  const display = { given_name: '<Ada>', name: 'Ada & Example', preferred_username: '"ada"' };
  for (const html of [homePage('actor', 'token', [], display), searchPage('', [], display)]) {
    assert.match(html, /<a[^>]*href="\/profile"[^>]*>Welcome, <bdi>&lt;Ada&gt;<\/bdi><\/a>/);
  }
  const html = profilePage('actor', 'token', display, [{ id: 'p', name: '<Project>', role: 'editor' }],
    [{ id: 'i', project_id: 'p', title: '<Work>', project_name: '<Project>', status: 'in-progress' }]);
  for (const value of ['Ada &amp; Example', '&quot;ada&quot;', 'Workspace user', 'actor', '/projects/p/overview',
    'Editor', 'View and edit work.', '&lt;Project&gt;', '/projects/p/issues/i', '&lt;Work&gt;',
    'In progress', 'action="/logout"', 'name="csrf" value="token"']) assert.ok(html.includes(value), value);
  assert.doesNotMatch(html, /<Ada>|<Project>|<Work>|href="\/account-admin"/);
});

test('legacy profile offers a neutral greeting and sign-in refresh guidance', () => {
  const html = profilePage('actor', 'token', {}, [], []);
  for (const value of ['Welcome, <bdi>Workspace user', 'Sign out and sign in again',
    'You have no projects yet.', 'No unfinished work is assigned to you.']) assert.ok(html.includes(value), value);
  assert.doesNotMatch(html, /Sign-in username/);
  assert.match(searchPage('', [], { name: 'Ada Example' }), /Welcome, <bdi>Ada Example/);
  assert.match(searchPage('', [], { preferred_username: 'ada' }), /Welcome, <bdi>ada/);
});

test('project and public help share the localized, accessible profile link only for signed-in users', () => {
  const name = '林'.repeat(120);
  const display = { given_name: name };
  const data = { project: { id: 'p', name: 'Project' }, role: 'viewer', view: 'backlog', issues: [], filters: [] };
  const help = actorDisplay => accountAdminPage('/admin', '/account', 'pilot', false, actorDisplay);
  for (const [locale, prefix] of [['en', 'Welcome, '], ['zh-CN', '欢迎，']]) {
    localized('pilot_language=' + locale, '/', () => {
      for (const html of [renderProject(data, 'token', display), help(display)]) {
        assert.ok(html.includes('href="/profile">' + prefix + '<bdi>' + name + '</bdi></a>'));
        assert.match(html, /class="skip" href="#main"[\s\S]*class="brand"[\s\S]*class="profile-link"[\s\S]*id="main"/);
      }
      assert.doesNotMatch(help(), /href="\/profile"|Welcome,|欢迎，/);
    });
  }
});
