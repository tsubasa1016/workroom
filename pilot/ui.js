import { minDate, maxDate } from './planning.js';

export function escape(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

const shortName = display => display.given_name || display.name || display.preferred_username;

export function page(title, body, workspace = false, { display, accountAdmin = true } = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)} | Workroom</title>
<link rel="stylesheet" href="/workroom.css"></head><body>
<a class="skip" href="#main">Skip to content</a>
<header><nav class="shell" aria-label="Workspace">
<a class="brand" href="/"><span aria-hidden="true" class="mark">W</span> Workroom</a>
<a href="/">Dashboard</a>${workspace ? '<a href="/search">Search</a>' : ''}
${display ? `<a class="profile-link" href="/profile">Welcome, <bdi>${escape(shortName(display) || 'Workspace user')}</bdi></a>` : ''}
${accountAdmin ? '<a href="/account-admin">Account administration instructions</a>' : ''}
</nav></header><main class="shell" id="main" tabindex="-1"><h1>${escape(title)}</h1>${body}</main></body></html>`;
}

function hidden(name, value) {
  return `<input type="hidden" name="${name}" value="${escape(value)}">`;
}

export function form(action, csrf, controls, label) {
  return `<form method="post" action="${action}">${csrf ? hidden('csrf', csrf) : ''}
${controls}<button>${label}</button></form>`;
}

const labels = { open: 'Open', 'in-progress': 'In progress', done: 'Done' };
export const statuses = Object.keys(labels);
const roles = { owner: 'Owner', editor: 'Editor', viewer: 'Viewer' };
const access = {
  owner: 'View and edit work, and manage project access.',
  editor: 'View and edit work.',
  viewer: 'View project work.',
};

function select(label, name, entries, selected, required = false) {
  return `<label>${label}<select name="${name}"${required ? ' required' : ''}>${entries.map(([value, text]) =>
    `<option value="${escape(value)}"${selected === value ? ' selected' : ''}>${escape(text)}</option>`).join('')}</select></label>`;
}

const statusField = selected => select('Status', 'status', Object.entries(labels), selected);
const membershipField = selected => select('Project role', 'role', Object.entries(roles).slice(1), selected);
const field = (label, name, value = '') =>
  `<label>${label}<input name="${name}" required maxlength="120" value="${escape(value)}"></label>`;
const dateField = (label, name, value, required) =>
  `<label>${label}<input type="date" name="${name}" min="${minDate}" max="${maxDate}" value="${escape(value ?? '')}"${required ? ' required' : ''}></label>`;
const dates = (entry = {}, required = false) => `<div class="date-fields">
${dateField('Start date', 'start', entry.start_date, required)}
${dateField('Finish date', 'finish', entry.finish_date, required)}</div>`;
const issueUrl = issue => `/projects/${escape(issue.project_id)}/issues/${escape(issue.id)}`;
const issueLink = issue => `<a href="${issueUrl(issue)}">${escape(issue.title)}</a>`;
const account = id => `<code>${escape(id)}</code>`;
const records = (entries, render, empty = 'No items yet.') => entries.length
  ? `<ul class="records">${entries.map(entry => `<li>${render(entry)}</li>`).join('')}</ul>`
  : `<p class="muted">${empty}</p>`;
const issueList = issues => records(issues, issue =>
  `${issueLink(issue)} <span class="metadata">${labels[issue.status]}${issue.project_name ? ' · ' + escape(issue.project_name) : ''}</span>`,
  'No issues found.');
const panel = (title, content) => `<section class="panel"><h2>${title}</h2>${content}</section>`;
const roleText = role => `<strong>${roles[role]}</strong> · ${access[role]}`;

const projectList = projects => records(projects, project =>
  `<a href="/projects/${escape(project.id)}/overview">${escape(project.name)}</a><span class="metadata">${roleText(project.role)}</span>`,
  'You have no projects yet.');

export function homePage(actor, csrf, projects, display = {}) {
  return page('Workroom dashboard', `<div class="account"><div><p><strong>Workspace user</strong> · Create and own projects. Access to shared projects depends on your project role.</p>
<p class="metadata">Your app ID <code id="app-id">${escape(actor)}</code></p></div>
${form('/logout', csrf, '', 'Sign out')}</div>
<div class="split">${panel('Projects', projectList(projects))}
${panel('Create project', form('/projects', csrf, field('Name', 'name'), 'Create project'))}</div>`, true, { display });
}

export function searchPage(search, issues, display = {}) {
  return page('Search issues', panel('Search by issue title', `<form method="get" action="/search"><label>Title
<input type="search" name="q" maxlength="120" value="${escape(search)}"></label><button>Search</button></form>
${search ? issueList(issues) : '<p class="muted">Enter a title to search your projects.</p>'}`), true, { display });
}

export function profilePage(actor, csrf, display, projects, issues) {
  const name = display.name || display.given_name;
  const username = display.preferred_username;
  return page('Your profile', `<div class="profile">${panel('Account', `<p><strong>Workspace user</strong></p>
<dl><dt>Name</dt><dd>${name ? `<bdi>${escape(name)}</bdi>` : 'Unavailable'}</dd>
${username ? `<dt>Sign-in username</dt><dd><bdi>${escape(username)}</bdi></dd>` : ''}
<dt>App ID</dt><dd>${account(actor)}</dd></dl>
${shortName(display) ? '' : '<p class="metadata">Sign out and sign in again to refresh your profile details.</p>'}
${form('/logout', csrf, '', 'Sign out')}`)}
${panel('Projects', projectList(projects))}
${panel('Assigned unfinished work', records(issues, issue =>
    `${issueLink(issue)} <span class="metadata">${escape(issue.project_name)} · ${labels[issue.status]}</span>`,
    'No unfinished work is assigned to you.'))}</div>`, true, { display, accountAdmin: false });
}

function overview({ project, role, actor, path, counts, attention, milestones, today, members }, csrf) {
  const owner = role === 'owner';
  const total = statuses.reduce((sum, status) => sum + Number(counts[status]), 0);
  const milestoneList = (entries, empty) => records(entries, entry =>
    `${escape(entry.name)} <time class="metadata" datetime="${escape(entry.due_date)}">${escape(entry.due_date)}</time>`, empty);
  const ordered = [...milestones].sort((a, b) => a.due_date.localeCompare(b.due_date));
  const overviewPath = path + '/overview';
  return `<div class="overview-grid">
${panel('Project brief', (project.brief ? `<p class="plain-text">${escape(project.brief)}</p>`
    : '<p class="muted">No project brief yet.</p>') + (owner ? form(overviewPath, csrf,
    `<label>Brief<textarea name="brief" maxlength="2000">
${escape(project.brief ?? '')}</textarea></label>`, 'Save brief') : ''))}
${panel('Issue progress', `<dl class="overview-counts">${statuses.map(status =>
    `<div><dt>${labels[status]}</dt><dd>${escape(counts[status])}</dd></div>`).join('')}</dl>
<p>${total ? Math.floor(counts.done / total * 100) + '% complete' : 'No issues yet.'}</p>`)}
${panel('Needs attention', '<p class="muted">This list shows at most ten matching issues.</p>' + records(attention, issue =>
    `${issueLink(issue)}<span class="metadata">${[issue.overdue ? 'Overdue · ' + escape(issue.finish_date) : '',
      issue.unassigned ? 'Unassigned' : ''].filter(Boolean).join(' · ')}</span>`, 'No issues need attention.'))}
${panel('Milestones', `<h3>Upcoming milestones</h3>
${milestoneList(ordered.filter(entry => entry.due_date >= today), 'No upcoming milestones.')}
<h3>Past milestones</h3>${milestoneList(ordered.filter(entry => entry.due_date < today), 'No past milestones.')}`)}
${panel('Project roster', records(members, member =>
    `<strong>${escape(member.display_label ?? 'No display label')}</strong> · ${roles[member.role]}
${member.user_id === actor ? ' · You' : ''}<span class="metadata">App ID ${account(member.user_id)}</span>
${owner ? `<details><summary>Edit display label</summary>${form(overviewPath + '/' + escape(member.user_id), csrf,
    `<label>Project display label<input name="label" maxlength="120" value="${escape(member.display_label ?? '')}"></label>`,
    'Save display label')}</details>` : ''}`))}
</div>`;
}

function backlog({ issues, filters, path, edit }, csrf) {
  const ordered = records(issues, issue => `${issueLink(issue)}
<span class="metadata">Rank ${issue.rank} · ${labels[issue.status]}</span>
${edit ? `<form class="rank-actions" method="post" action="${issueUrl(issue)}/rank">${hidden('csrf', csrf)}
${[['up', 'Up'], ['down', 'Down'], ['top', 'To top']].map(([value, label]) =>
    `<button name="direction" value="${value}" aria-label="${label} in backlog for ${escape(issue.title)}">${label}</button>`).join('')}</form>` : ''}`,
  'No issues yet.');
  return `<div class="split">${panel('Backlog', ordered)}
<div>${edit ? panel('Create issue', form(path + '/issues', csrf, field('Title', 'title'), 'Create issue')) : ''}
${panel('Shared filters', records(filters, filter =>
    `<a href="${path}/filters/${filter.id}">${escape(filter.name)}</a> <span class="metadata">${labels[filter.status]}</span>`) +
    (edit ? form(path + '/filters', csrf, field('Name', 'name') + statusField(), 'Save filter') : ''))}</div></div>`;
}

function board({ issues, sprints = [], sprint, path, edit }, csrf) {
  return `<h2>Board</h2>
${sprints.length ? `<form class="board-filter" method="get" action="${path}/board">
${select('Sprint scope', 'sprint', [['', 'All work'], ...sprints.map(entry => [entry.id, entry.name])], sprint)}
<button>Apply scope</button></form>` : ''}
<div class="board">${Object.entries(labels).map(([status, label]) => {
    const cards = issues.filter(issue => issue.status === status);
    return `<section class="lane"><h3>${label} <span class="count">(${cards.length})</span></h3>
${cards.map(issue => `<article class="card"><p class="metadata">Rank ${issue.rank}</p><h4>${issueLink(issue)}</h4>
${edit ? form(issueUrl(issue) + '/move', csrf, (sprint ? hidden('sprint', sprint) : '') + statusField(status), 'Move') : ''}
</article>`).join('') || '<p class="muted">No issues</p>'}</section>`;
  }).join('')}</div>`;
}

const day = date => Date.parse(date) / 86400000;

function timeline(issues, milestones) {
  const entries = issues.filter(issue => issue.start_date).map(issue => ({
    title: issueLink(issue), start: issue.start_date, finish: issue.finish_date, color: issue.status,
  }));
  entries.push(...milestones.map(milestone => ({
    title: escape(milestone.name), start: milestone.due_date, finish: milestone.due_date, color: 'milestone',
  })));
  if (!entries.length) return '<p class="muted">No scheduled work yet.</p>';
  let first = entries[0].start;
  let last = entries[0].finish;
  for (const { start, finish } of entries) {
    if (start < first) first = start;
    if (finish > last) last = finish;
  }
  const span = day(last) - day(first) + 1;
  return `<div class="chart-scroll" tabindex="0" role="region" aria-label="Schedule timeline">
<div class="chart"><div class="chart-row"><strong>Schedule</strong><div class="axis"><time>${first}</time><time>${last}</time></div></div>
${records(entries, ({ title, start, finish, color }) => `<div class="chart-row"><div><strong>${title}</strong>
<span class="metadata">${color === 'milestone' ? 'Milestone · ' : ''}${start}${start === finish ? '' : ' to ' + finish}</span></div>
<div class="chart-track" aria-hidden="true"><span class="bar ${color}" style="left:${(day(start) - day(first)) / span * 100}%;width:${(day(finish) - day(start) + 1) / span * 100}%"></span></div></div>`)}
</div></div>`;
}

function gantt({ issues, milestones, dependencies, path, edit }, csrf) {
  const choices = [['', 'Select issue'], ...issues.map(issue => [issue.id, issue.title])];
  const issueById = new Map(issues.map(issue => [issue.id, issue]));
  const dependenciesList = records(dependencies, ({ predecessor_id, successor_id }) => {
    const predecessor = issueById.get(predecessor_id);
    const successor = issueById.get(successor_id);
    const conflict = predecessor.finish_date && successor.start_date && predecessor.finish_date > successor.start_date;
    return `${issueLink(predecessor)} → ${issueLink(successor)} ${conflict ? '<span class="conflict">Schedule conflict</span>' : ''}
${edit ? form(path + '/dependencies', csrf, hidden('predecessor', predecessor_id) + hidden('successor', successor_id) +
      hidden('operation', 'remove'), 'Remove dependency') : ''}`;
  });
  return `${panel('Gantt', timeline(issues, milestones))}
${panel('Issue dates', (edit ? '<p class="metadata">Enter both dates, or clear both to unschedule an issue.</p>' : '') + records(issues, issue => `${issueLink(issue)}
${edit ? form(issueUrl(issue) + '/schedule', csrf, dates(issue), 'Save dates')
    : `<span class="metadata">${issue.start_date ? issue.start_date + ' to ' + issue.finish_date : 'Unscheduled'}</span>`}`))}
<div class="split equal">${panel('Milestones', records(milestones, entry => `${escape(entry.name)} · ${entry.due_date}
${edit ? `<details><summary>Edit ${escape(entry.name)}</summary>
${form(path + '/milestones/' + entry.id, csrf, field('Name', 'name', entry.name) +
    dateField('Date', 'date', entry.due_date, true), 'Save milestone')}
${form(path + '/milestones/' + entry.id + '/remove', csrf, '', 'Remove milestone')}</details>` : ''}`) +
  (edit ? form(path + '/milestones', csrf, field('Name', 'name') + dateField('Date', 'date', '', true), 'Add milestone') : ''))}
${panel('Dependencies', dependenciesList +
  (edit && issues.length > 1 ? form(path + '/dependencies', csrf,
    hidden('operation', 'add') + select('Predecessor', 'predecessor', choices, '', true) +
    select('Successor', 'successor', choices, '', true),
    'Add dependency') : ''))}</div>`;
}

function plan({ view, issues, path, edit, epics, sprints }, csrf) {
  const sprint = view === 'sprints';
  const label = sprint ? 'Sprint' : 'Epic';
  const entries = sprint ? sprints : epics;
  return panel(label + 's', records(entries, entry => `<h3>${escape(entry.name)}</h3>
${sprint ? `<p class="metadata">${entry.start_date} to ${entry.finish_date}</p>
<p><a href="${path}/board?sprint=${entry.id}">View sprint board</a></p>` : ''}
${issueList(issues.filter(issue => issue[sprint ? 'sprint_id' : 'epic_id'] === entry.id))}`)
    + (edit ? form(path + '/' + view, csrf, field('Name', 'name') + (sprint ? dates({}, true) : ''), 'Create ' + label.toLowerCase()) : ''));
}

function membership({ path, members, role }, csrf) {
  if (role !== 'owner') return panel('Project access', '<p>Ask the project owner to change your access.</p>');
  return panel('Project access', form(path + '/members', csrf,
    '<label>Workspace user’s app ID<input name="user" required maxlength="36"></label>' + membershipField('editor'),
    'Grant access') + records(members, member => `${account(member.user_id)} · ${roles[member.role]}
${member.role === 'owner' ? '' : `<div class="membership-actions">
${form(path + '/members', csrf, hidden('user', member.user_id) + membershipField(member.role), 'Save role')}
${form(path + '/members/' + member.user_id + '/remove', csrf, '', 'Remove access')}</div>`}`));
}

function issueDetail({ issue, comments, subtasks, epics, sprints, members, edit }, csrf) {
  const path = issueUrl(issue);
  const entryChoices = entries => [['', 'None'], ...entries.map(entry => [entry.id, entry.name])];
  const nameOf = (entries, id) => escape(entries.find(entry => entry.id === id)?.name ?? 'None');
  const details = `<p class="metadata">Rank ${issue.rank} · <strong>${escape(issue.status)}</strong> (${labels[issue.status]})</p>
<p>Epic · ${nameOf(epics, issue.epic_id)}</p><p>Sprint · ${nameOf(sprints, issue.sprint_id)}</p>
<p>Assignee · ${issue.assignee_id ? account(issue.assignee_id) : 'Unassigned'}</p>
${edit ? form(path, csrf, statusField(issue.status), 'Update status') + form(path + '/details', csrf,
  field('Title', 'title', issue.title) + select('Epic', 'epic', entryChoices(epics), issue.epic_id)
  + select('Sprint', 'sprint', entryChoices(sprints), issue.sprint_id)
  + select('Assignee', 'assignee', [['', 'Unassigned'], ...members.map(member =>
    [member.user_id, member.user_id + ' · ' + roles[member.role]])], issue.assignee_id), 'Save details') : ''}`;
  return `<div class="split">${panel('Issue details', details)}<div>
${panel('Subtasks', records(subtasks, subtask => `${escape(subtask.title)} · ${subtask.done ? 'Done' : 'Open'}
${edit ? form(path + '/subtasks', csrf, hidden('subtask', subtask.id) + hidden('done', !subtask.done),
    subtask.done ? 'Reopen' : 'Complete') : ''}`) + (edit ? form(path + '/subtasks', csrf, field('Title', 'title'), 'Add subtask') : ''))}
${panel('Comments', records(comments, comment => `<p class="metadata">${account(comment.author_id)}
· ${comment.created_at.toISOString().slice(0, 16).replace('T', ' ')} UTC</p><p class="plain-text">${escape(comment.body)}</p>`)
    + (edit ? form(path + '/comments', csrf, '<label>Comment<textarea name="comment" required maxlength="2000"></textarea></label>',
      'Post comment') : ''))}</div></div>`;
}

export function renderProject(data, csrf) {
  const { project, role, view, issue, filter } = data;
  const path = '/projects/' + escape(project.id);
  const context = { ...data, path, edit: role === 'owner' || role === 'editor' };
  const tabs = [['overview', 'Overview'], ['backlog', 'Backlog'], ['board', 'Board'], ['gantt', 'Gantt'], ['epics', 'Epics'],
    ['sprints', 'Sprints'], ['members', 'Access']];
  const nav = `<p class="project-access">${issue || filter ? `<a href="${path}">${escape(project.name)}</a> · ` : ''}${roleText(role)}</p>
<nav class="tabs" aria-label="Project views">${tabs.map(([key, label]) =>
    `<a href="${path}${key === 'backlog' ? '' : '/' + key}"${view === key ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>`;
  const sections = { overview, backlog, board, gantt, epics: plan, sprints: plan, members: membership };
  const content = issue ? issueDetail(context, csrf)
    : filter ? panel('Shared filter · ' + labels[filter.status], issueList(data.issues))
      : sections[view](context, csrf);
  return page(issue?.title ?? filter?.name ?? project.name, nav + content, true);
}
