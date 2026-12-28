import test from 'node:test';
import assert from 'node:assert/strict';
import { localized, destination, preference, languageCookie } from '../i18n.js';
import { accountAdminPage, homePage, profilePage, searchPage, renderProject } from '../ui.js';

const id = '01234567-1234-1234-1234-0123456789ab';
const board = '/projects/' + id + '/board?sprint=' + id;

test('language returns only to exact read routes with single allowed filters', () => {
  for (const path of ['/', '/profile', '/account-admin', '/search?q=A%26B', '/search?q=why?', board,
    '/projects/' + id + '/issues/' + id]) assert.equal(destination(path), path);
  for (const path of ['//evil', 'https://evil', '/\\evil', '/login', '/logout', '/callback?code=x',
    '/foo/../profile', '/%2fexample', '/profile#x', '/profile?next=x', '/search?q=x&q=y',
    '/search?q=%00', '/search?q=%ZZ', '/search?q=%ff', board + '&sprint=', board + '/move', '/projects/' + id + '/issues']) {
    assert.equal(destination(path), null, path);
  }
});

test('request locale is isolated and only UI strings change', async () => {
  await Promise.all(['zh-CN', 'en'].map(lang => localized('pilot_language=' + lang, board, async () => {
    await new Promise(resolve => setImmediate(resolve));
    const html = renderProject({ project: { id, name: 'Board' }, role: 'editor', view: 'board',
      issues: [{ id, project_id: id, title: 'Open', status: 'open', rank: 1 }],
      sprints: [{ id, name: 'All work' }], sprint: id }, 'token');
    assert.ok(html.includes('lang="' + lang + '"') && html.includes('value="' + board + '"'));
    assert.match(html, /<h1>Board<\/h1>.*>Open<\/a>/s);
    assert.match(html, /selected>All work</);
    assert.ok(html.includes(lang === 'en' ? '>Open</option>' : '>待处理</option>'));
    assert.ok(searchPage('Search', [], { name: 'Search' }).includes('<bdi>Search</bdi>'));
  })));
});

test('strict preferences and persistent non-auth cookie', () => {
  assert.equal(preference(), 'en');
  assert.equal(preference('pilot_language=zh-CN; pilot_language=en'), 'en');
  assert.equal(preference('pilot_language=zh'), 'en');
  assert.equal(languageCookie('zh-CN'), 'pilot_language=zh-CN; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000');
});

test('Chinese forms preserve English user data, escaping and stable action values', () => {
  localized('pilot_language=zh-CN', '/', () => {
    const project = { id, name: 'Dashboard', brief: 'Save brief' };
    const issue = { id, project_id: id, title: 'Issue details', status: 'done', rank: 2, epic_id: id };
    const data = { project, role: 'owner', members: [{ user_id: id, role: 'owner', display_label: 'Owner' }],
      epics: [{ id, name: 'None' }], sprints: [], issues: [issue], milestones: [], filters: [], dependencies: [] };
    const detail = renderProject({ ...data, issue, comments: [
      { author_id: id, created_at: new Date(0), body: 'Comments <Open>' },
    ], subtasks: [{ id, title: 'Done', done: true }] }, 'csrf');
    for (const fragment of ['<h1>Issue details</h1>', '<h2>工作项详情</h2>', 'Comments &lt;Open&gt;',
      'Done · 已完成', 'value="done" selected>已完成', 'selected>None</option>', '发表评论',
      'aria-label="项目视图"', 'value="Issue details"']) assert.ok(detail.includes(fragment), fragment);
    const overview = renderProject({ ...data, view: 'overview', counts: { open: 0, 'in-progress': 0, done: 1 },
      attention: [], today: '2026-01-01' }, 'csrf');
    assert.match(overview, /<strong>Owner<\/strong> · 项目所有者/);
    assert.match(overview, /Save brief<\/textarea>.*保存简介/s);
    for (const [view, text] of Object.entries({ gantt: '暂无排期。', epics: '创建工作项分组',
      sprints: '创建迭代', members: 'value="editor" selected>编辑者', backlog: '将“Issue details”上移' })) {
      assert.ok(renderProject({ ...data, view }, 'csrf').includes(text), view);
    }
  });
});

test('authentication callbacks never appear in the language form', () => {
  localized(undefined, '/callback?code=example&state=example', () => {
    const html = searchPage('', []);
    assert.match(html, /<html lang="en">/);
    assert.match(html, /name="returnTo" value="\/"/);
    assert.doesNotMatch(html, /callback|example/);
  });
});


const zh = render => localized('pilot_language=zh-CN', '/', render);
const sample = { project: { id, name: 'Search' }, role: 'owner', members: [], issues: [],
  epics: [], sprints: [], filters: [], milestones: [], dependencies: [] };
const viewPage = (view, extra = {}) => renderProject({ ...sample, view, ...extra }, 'csrf');

test('Chinese dashboard navigation, heading and document title', () => zh(() => {
  const html = homePage(id, 'csrf', []);
  assert.ok(html.includes('<a href="/">工作台</a>'));
  assert.ok(html.includes('<h1>我的工作台</h1>'));
  assert.ok(html.includes('<title>我的工作台 | Workroom</title>'));
}));

test('Chinese names, search, assignment and planning copy reflect the field context', () => zh(() => {
  assert.match(searchPage('', []), /搜索工作项.*输入完整或部分标题，搜索您有权查看的工作项。/s);
  assert.match(homePage(id, 'csrf', []), /项目名称<input/);
  assert.match(profilePage(id, 'csrf', { name: 'Name' }, [], []),
    /姓名<\/dt><dd><bdi>Name.*分配给我的未完成工作项.*目前没有分配给您的未完成工作项。/s);
  assert.match(viewPage('backlog'), /创建工作项.*暂无共享筛选条件。.*筛选条件名称<input/s);
  assert.match(viewPage('board'), /暂无工作项/);
  assert.match(viewPage('sprints'), /迭代名称<input/);
  assert.match(viewPage('epics'), /工作项分组名称<input/);
  assert.match(viewPage('gantt', { issues: [1, 2].map(id => ({ id, title: 'Open' })) }),
    /工作项排期.*里程碑名称<input.*前置工作项.*选择工作项.*后续工作项/s);
  assert.match(viewPage('members', { role: 'viewer' }), /仅可查看项目内容。.*项目所有者/s);
}));

for (const lang of ['en', 'zh-CN']) {
  test(lang + ' warns only in the owner’s remove access form', () =>
    localized('pilot_language=' + lang, '/', () => {
      const warning = lang === 'en'
        ? 'Removing access will unassign all work items assigned to this member in this project.'
        : '撤销权限后，本项目中分配给该成员的所有工作项都将变为未分配。';
      const members = [{ user_id: id, role: 'editor' }];
      const html = viewPage('members', { members });
      const forms = html.match(/<form\b[^>]*>.*?<\/form>/gs);
      const remove = forms.find(form => form.includes('/members/' + id + '/remove"'));
      assert.ok(remove.includes(warning));
      assert.equal(html.split(warning).length, 2);
      for (const role of ['editor', 'viewer']) {
        assert.ok(!viewPage('members', { role, members }).includes(warning));
      }
    }));

  test(lang + ' preserves stored text and escapes whole action labels exactly once', () =>
    localized('pilot_language=' + lang, '/', () => {
      const title = 'Open 工作项 "$&" <x> {title}';
      const safe = 'Open 工作项 &quot;$&amp;&quot; &lt;x&gt; {title}';
      const issue = { id, project_id: id, title, status: 'open', rank: 1 };
      const html = viewPage('backlog', { issues: [issue], filters: [{ id, name: 'Done', status: 'open' }] });
      for (const action of lang === 'en' ? ['Up', 'Down', 'To top'] : ['上移', '下移', '移至待办列表顶部']) {
        const label = lang === 'en' ? action + ' in backlog for ' + safe : '将“' + safe + '”' + action;
        assert.ok(html.includes('aria-label="' + label + '"'), label);
      }
      if (lang === 'zh-CN') assert.match(html, /value="top"[^>]*>移至列表顶部<\/button>/);
      assert.ok(html.includes('>' + safe + '</a>') && html.includes('>Done</a>'));
      const overview = viewPage('overview', { counts: { open: 1, 'in-progress': 0, done: 1 },
        attention: [], today: '2026-01-01', milestones: [{ name: title, due_date: '2025-12-31' }],
        members: [{ user_id: id, role: 'editor', display_label: 'Editor' }] });
      assert.ok(overview.includes(lang === 'en' ? '50% complete' : '已完成 50%'));
      assert.ok(overview.includes((lang === 'en' ? 'Past milestones' : '今天之前的里程碑（UTC）') + '</h3><ul class="records"><li>' + safe));
      assert.match(overview, /<strong>Editor<\/strong>/);
      if (lang === 'zh-CN') assert.match(overview, /该成员在本项目中的显示名称<input/);
      assert.equal(issue.title, title);
    }));
}

test('operator help keeps realm identifiers literal and owns the links', () => zh(() => {
  const pilot = accountAdminPage('/admin', '/account', 'pilot', false);
  assert.match(pilot, /href="\/admin" rel="noreferrer">Keycloak 管理控制台<\/a>.*运维账户.*pilot 域/s);
  assert.doesNotMatch(pilot, /试用|账户控制台/);
  const company = accountAdminPage('/admin', '/account', '<team>', true);
  assert.match(company, /<strong>&lt;team&gt;<\/strong>.*href="\/account" rel="noreferrer">Keycloak 账户控制台<\/a>.*。/s);
}));

test('Chinese planning empty states distinguish an empty group from a search miss', () => zh(() => {
  for (const view of ['epics', 'sprints']) {
    const html = viewPage(view, { [view]: [{ id, name: 'Search' }] });
    assert.match(html, /<h3>Search<\/h3>.*暂无工作项。/s);
  }
  assert.match(searchPage('Open', []), /未找到工作项。/);
  assert.match(viewPage('backlog'), /可管理项目访问权限、项目简介和成员在本项目中的显示名称/);
  assert.match(viewPage('backlog', { role: 'editor' }), /可编辑工作项和排期，创建分组、迭代和共享筛选条件/);
}));

test('English operator links and scheduling messages preserve wording and escaped content', () => {
  const html = accountAdminPage('/admin?a=1&b=2', '/account', 'team', true);
  assert.match(html, /Open the <a href="\/admin\?a=1&amp;b=2" rel="noreferrer">Keycloak Admin Console<\/a> and sign in with an operator account\./);
  assert.match(html, /Switch to the <strong>team<\/strong> realm\./);
  assert.match(html, /Manage your own credentials in the <a href="\/account" rel="noreferrer">Keycloak Account Console<\/a>\./);
  const gantt = viewPage('gantt', { milestones: [{ id, name: '<Open>', due_date: '2026-03-02' }] });
  assert.match(gantt, /Milestone · 2026-03-02.*Edit &lt;Open&gt;.*Name<input/s);
});

test('Chinese planning distinguishes grouping, board filtering and saved status views', () => zh(() => {
  const issue = { id, project_id: id, title: 'Epic', status: 'open', rank: 7 };
  const boardHtml = viewPage('board', { sprints: [{ id, name: 'Scope' }], sprint: id, issues: [issue] });
  assert.match(boardHtml, /按迭代筛选<select name="sprint".*selected>Scope.*待办列表顺序 7/s);
  assert.match(viewPage('backlog'), /共享筛选条件按工作项状态筛选，项目成员均可使用。/);
  assert.match(viewPage(null, { filter: { name: 'Open', status: 'done' } }), /<h1>Open<.*共享筛选条件 · 状态为“已完成”/s);
  const html = viewPage(null, { issue, comments: [], subtasks: [
    { id, title: 'Done', done: true }, { id: 'b', title: 'Open', done: false },
  ] });
  assert.match(html, /<h1>Epic<.*工作项分组 · 未分组.*所属迭代 · 未安排迭代/s);
  assert.match(html, /name="done" value="false".*标为未完成.*Open · 未完成.*name="done" value="true".*标为已完成/s);
}));

test('Chinese access and dependency actions identify their objects and direction', () => zh(() => {
  assert.match(profilePage(id, 'csrf', {}, [], []), /姓名<\/dt><dd>暂无姓名信息.*用户 ID.*可访问的项目/s);
  const members = viewPage('members', { members: [{ user_id: id, role: 'viewer' }] });
  assert.match(members, /用户 ID.*授予项目访问权限.*保存项目角色.*撤销项目访问权限/s);
  const issues = ['A', 'B'].map(id => ({ id, project_id: 'p', title: id, start_date: '2026-01-01', finish_date: '2026-01-02' }));
  const gantt = viewPage('gantt', { issues, dependencies: [{ predecessor_id: 'A', successor_id: 'B' }] });
  assert.match(gantt, /aria-label="排期时间轴"/);
  assert.match(gantt, /前置工作项：<a [^>]+>A<\/a> → 后续工作项：<a [^>]+>B<\/a>/);
}));

test('milestones on the UTC boundary stay in the upcoming list regardless of work progress', () => zh(() => {
  const html = viewPage('overview', { counts: { open: 0, 'in-progress': 0, done: 0 }, attention: [],
    today: '2026-03-01', milestones: [
      { name: 'Today', due_date: '2026-03-01' }, { name: 'Yesterday', due_date: '2026-02-28' },
    ] });
  assert.match(html, /今天及以后的里程碑（UTC）.*>Today .*今天之前的里程碑（UTC）.*>Yesterday /s);
  const milestones = html.split('<h2>里程碑</h2>')[1].split('</section>')[0];
  assert.doesNotMatch(milestones, /逾期|已完成|未完成/);
}));

test('English retains context-specific fallback labels and dependency links', () => {
  const issue = { id, project_id: id, title: 'Group', status: 'open', rank: 1 };
  const detail = viewPage(null, { issue, comments: [], subtasks: [{ id, title: 'Task', done: false }] });
  assert.match(detail, /Epic · None.*Sprint · None.*Task · Open.*>Complete<.*No items yet\./s);
  assert.match(viewPage('epics'), /<h2>Epics<\/h2><p class="muted">No items yet\.<\/p>/);
  assert.match(viewPage('backlog'), /<h2>Shared filters<\/h2><p class="muted">No items yet\.<\/p>/);
  assert.match(viewPage('gantt', { issues: [issue, { ...issue, id: 'b', title: 'Next' }],
    dependencies: [{ predecessor_id: id, successor_id: 'b' }] }), />Group<\/a> → <a [^>]+>Next<\/a>/);
});

for (const [lang, edit, appId] of [['en', 'Edit overview', 'App ID'], ['zh-CN', '编辑概览', '用户 ID']]) {
  test('Overview ends with one closed owner editor in ' + lang, () => localized('pilot_language=' + lang, '/', () => {
    const data = { project: { id, name: 'Test', brief: '<Brief>' }, attention: [],
      counts: { open: 0, 'in-progress': 0, done: 0 },
      members: ['first', 'second'].map(user_id => ({ user_id, role: 'editor', display_label: '"Same"' })) };
    const html = viewPage('overview', data);
    const [read, editor, ...extra] = html.split('<details');
    assert.ok(editor && !extra.length);
    assert.match(read, /&lt;Brief&gt;.*<code>first<\/code>.*<code>second<\/code>.*<\/section>\s*<\/div>\s*$/s);
    assert.doesNotMatch(read, /name="(brief|label)"/);
    assert.ok(editor.startsWith(' class="overview-edit"><summary>' + edit + '</summary>'));
    const forms = editor.split('</details>')[0].split('<form').slice(1);
    assert.equal(forms.length, 3);
    assert.match(forms[0], /name="brief"[^>]*>\s*&lt;Brief&gt;<\/textarea>/);
    data.members.forEach(({ user_id }, index) => {
      const form = forms[index + 1];
      assert.ok(form.includes('/overview/' + user_id + '"'));
      assert.ok(form.includes(appId + ' <code>' + user_id + '</code>'));
      assert.match(form, /name="label"[^>]*value="&quot;Same&quot;"/);
    });
    for (const role of ['editor', 'viewer']) {
      const page = viewPage('overview', { ...data, role });
      assert.doesNotMatch(page, /<details|name="(brief|label)"/);
      assert.ok(!page.includes(edit));
    }
  }));
}
