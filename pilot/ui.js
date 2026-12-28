import { language, returnPage, t } from './i18n.js';
import { minDate, maxDate } from './planning.js';

export function escape(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

// Substitute once, then escape the entire result for text or a quoted attribute.
function message(key, values) {
  return escape(t(key).replace(/\{(\w+)\}/g, (_, name) => values[name]));
}

// A single inline element is built by the UI. Catalog text cannot supply markup.
function inline(key, slot, element) {
  return escape(t(key)).replace(slot, () => element);
}

const range = (start, finish) => message('{start} to {finish}', { start, finish });

export function accountAdminPage(adminConsole, accountConsole, realm, companyMode, display) {
  const link = (url, key) => `<a href="${escape(url)}" rel="noreferrer">${escape(t(key))}</a>`;
  const login = inline('Open the {console} and sign in with an operator account.', '{console}',
    link(adminConsole, 'Keycloak Admin Console'));
  const instructions = companyMode
    ? inline('Switch to the {realm} realm. Under Users, create or manage accounts and set credentials. Project owners manage project access inside Workroom.',
      '{realm}', `<strong>${escape(realm)}</strong>`)
    : t('Switch to the pilot realm. Under Users, create or manage pilot accounts and set credentials. Users sign in to Workroom with their pilot account. Project owners manage project access inside Workroom.');
  const credentials = companyMode ? inline('Manage your own credentials in the {console}.', '{console}',
    link(accountConsole, 'Keycloak Account Console')) : '';
  return page(t('Account administration'), `<section class="panel">
<p>${login}</p><p>${instructions}</p>${credentials ? `<p>${credentials}</p>` : ''}</section>`, false, { display });
}

const shortName = display => display.given_name || display.name || display.preferred_username;

export function page(title, body, workspace = false, { display, accountAdmin = true } = {}) {
  const greetingName = display && escape(shortName(display) || t('Workspace user'));
  return `<!doctype html><html lang="${language()}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)} | Workroom</title>
<link rel="stylesheet" href="/workroom.css"></head><body>
<a class="skip" href="#main">${t('Skip to content')}</a>
<header><div class="shell">
<a class="brand" href="/"><span aria-hidden="true" class="mark">W</span> Workroom</a>
${display ? `<a class="profile-link" title="${greetingName}" href="/profile">${inline('Welcome, {name}', '{name}', `<bdi>${greetingName}</bdi>`)}</a>` : ''}
</div></header>
<div class="navigation"><nav class="shell" aria-label="${t('Workspace')}">
<a href="/">${t('Dashboard')}</a>${workspace ? `<a href="/search">${t('Search')}</a>` : ''}
${accountAdmin ? `<a href="/account-admin">${t('Account administration instructions')}</a>` : ''}
<form class="language" method="post" action="/language" aria-label="${t('Language')}">
${hidden('returnTo', returnPage())}
<span>${t('Language')}</span>
<button name="language" value="en" lang="en" aria-pressed="${language() === 'en'}">English</button>
<button name="language" value="zh-CN" lang="zh-CN" aria-pressed="${language() === 'zh-CN'}">简体中文</button>
</form></nav></div><main class="shell" id="main" tabindex="-1"><h1>${escape(title)}</h1>${body}</main></body></html>`;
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
const options = entries => Object.entries(entries).map(([value, key]) => [value, t(key)]);

function select(label, name, entries, selected, required = false) {
  return `<label>${label}<select name="${name}"${required ? ' required' : ''}>${entries.map(([value, text]) =>
    `<option value="${escape(value)}"${selected === value ? ' selected' : ''}>${escape(text)}</option>`).join('')}</select></label>`;
}

const statusField = selected => select(t('Status'), 'status', options(labels), selected);
const membershipField = selected => select(t('Project role'), 'role', options(roles).slice(1), selected);
const field = (label, name, value = '') =>
  `<label>${label}<input name="${name}" required maxlength="120" value="${escape(value)}"></label>`;
const dateField = (label, name, value, required) =>
  `<label>${label}<input type="date" name="${name}" min="${minDate}" max="${maxDate}" value="${escape(value ?? '')}"${required ? ' required' : ''}></label>`;
const dates = (entry = {}, required = false) => `<div class="date-fields">
${dateField(t('Start date'), 'start', entry.start_date, required)}
${dateField(t('Finish date'), 'finish', entry.finish_date, required)}</div>`;
const issueUrl = issue => `/projects/${escape(issue.project_id)}/issues/${escape(issue.id)}`;
const issueLink = issue => `<a href="${issueUrl(issue)}">${escape(issue.title)}</a>`;
const account = id => `<code>${escape(id)}</code>`;
const records = (entries, render, empty = t('No items yet.')) => entries.length
  ? `<ul class="records">${entries.map(entry => `<li>${render(entry)}</li>`).join('')}</ul>`
  : `<p class="muted">${empty}</p>`;
const issueList = (issues, empty = t('No issues found.')) => records(issues, issue =>
  `${issueLink(issue)} <span class="metadata">${t(labels[issue.status])}${issue.project_name ? ' · ' + escape(issue.project_name) : ''}</span>`,
  empty);
const panel = (title, content) => `<section class="panel"><h2>${title}</h2>${content}</section>`;
const roleText = role => `<strong>${t(roles[role])}</strong> · ${t(access[role])}`;

const projectList = projects => records(projects, project =>
  `<a href="/projects/${escape(project.id)}/overview">${escape(project.name)}</a><span class="metadata">${roleText(project.role)}</span>`,
  t('You have no projects yet.'));

export function homePage(actor, csrf, projects, display = {}) {
  return page(t('Workroom dashboard'), `<div class="account"><div><p><strong>${t('Workspace user')}</strong> · ${t('Create and own projects. Access to shared projects depends on your project role.')}</p>
<p class="metadata">${t('Your app ID')} <code id="app-id">${escape(actor)}</code></p></div>
${form('/logout', csrf, '', t('Sign out'))}</div>
<div class="split">${panel(t('Projects'), projectList(projects))}
${panel(t('Create project'), form('/projects', csrf, field(t('Project name', 'Name'), 'name'), t('Create project')))}</div>`, true, { display });
}

export function searchPage(search, issues, display = {}) {
  return page(t('Search issues'), panel(t('Search by issue title'), `<form method="get" action="/search"><label>${t('Issue title', 'Title')}
<input type="search" name="q" maxlength="120" value="${escape(search)}"></label><button>${t('Search')}</button></form>
${search ? issueList(issues) : `<p class="muted">${t('Enter a title to search your projects.')}</p>`}`), true, { display });
}

export function profilePage(actor, csrf, display, projects, issues) {
  const name = display.name || display.given_name;
  const username = display.preferred_username;
  return page(t('Your profile'), `<div class="profile">${panel(t('Account'), `<p><strong>${t('Workspace user')}</strong></p>
<dl><dt>${t('Full name', 'Name')}</dt><dd>${name ? `<bdi>${escape(name)}</bdi>` : t('Unavailable')}</dd>
${username ? `<dt>${t('Sign-in username')}</dt><dd><bdi>${escape(username)}</bdi></dd>` : ''}
<dt>${t('App ID')}</dt><dd>${account(actor)}</dd></dl>
${shortName(display) ? '' : `<p class="metadata">${t('Sign out and sign in again to refresh your profile details.')}</p>`}
${form('/logout', csrf, '', t('Sign out'))}`)}
${panel(t('Projects'), projectList(projects))}
${panel(t('Assigned unfinished work'), records(issues, issue =>
    `${issueLink(issue)} <span class="metadata">${escape(issue.project_name)} · ${t(labels[issue.status])}</span>`,
    t('No unfinished work is assigned to you.')))}</div>`, true, { display, accountAdmin: false });
}

function overview({ project, role, actor, path, counts, attention, milestones, today, members }, csrf) {
  const owner = role === 'owner';
  const total = statuses.reduce((sum, status) => sum + Number(counts[status]), 0);
  const milestoneList = (entries, empty) => records(entries, entry =>
    `${escape(entry.name)} <time class="metadata" datetime="${escape(entry.due_date)}">${escape(entry.due_date)}</time>`, empty);
  const ordered = [...milestones].sort((a, b) => a.due_date.localeCompare(b.due_date));
  return `<div class="overview-grid">
${panel(t('Project brief'), project.brief ? `<p class="plain-text">${escape(project.brief)}</p>`
    : `<p class="muted">${t('No project brief yet.')}</p>`)}
${panel(t('Issue progress'), `<dl class="overview-counts">${statuses.map(status =>
    `<div><dt>${t(labels[status])}</dt><dd>${escape(counts[status])}</dd></div>`).join('')}</dl>
<p>${total ? message('{percent}% complete', { percent: Math.floor(counts.done / total * 100) }) : t('No issues yet.')}</p>`)}
${panel(t('Needs attention'), `<p class="muted">${t('This list shows at most ten matching issues.')}</p>` + records(attention, issue =>
    `${issueLink(issue)}<span class="metadata">${[issue.overdue ? message('Overdue · {date}', { date: issue.finish_date }) : '',
      issue.unassigned ? t('Unassigned') : ''].filter(Boolean).join(' · ')}</span>`, t('No issues need attention.')))}
${panel(t('Milestones'), `<h3>${t('Upcoming milestones')}</h3>
${milestoneList(ordered.filter(entry => entry.due_date >= today), t('No upcoming milestones.'))}
<h3>${t('Past milestones')}</h3>${milestoneList(ordered.filter(entry => entry.due_date < today), t('No past milestones.'))}`)}
${panel(t('Project roster'), records(members, member =>
    `<strong>${escape(member.display_label ?? t('No display label'))}</strong> · ${t(roles[member.role])}
${member.user_id === actor ? ' · ' + t('You') : ''}<span class="metadata">${t('App ID')} ${account(member.user_id)}</span>`))}
</div>
${owner ? overviewEditor(path + '/overview', project.brief, members, csrf) : ''}`;
}

function overviewEditor(path, brief, members, csrf) {
  return `<details class="overview-edit"><summary>${t('Edit overview')}</summary>
${form(path, csrf, `<label>${t('Brief')}<textarea name="brief" maxlength="2000">
${escape(brief ?? '')}</textarea></label>`, t('Save brief'))}
${members.map(member => form(path + '/' + escape(member.user_id), csrf,
    `<label><span class="metadata">${t('App ID')} ${account(member.user_id)}</span>
${t('Project display label')}<input name="label" maxlength="120" value="${escape(member.display_label ?? '')}"></label>`,
    t('Save display label'))).join('')}
</details>`;
}

function backlog({ issues, filters, path, edit }, csrf) {
  const ordered = records(issues, issue => `${issueLink(issue)}
<span class="metadata">${t('Rank')} ${issue.rank} · ${t(labels[issue.status])}</span>
${edit ? `<form class="rank-actions" method="post" action="${issueUrl(issue)}/rank">${hidden('csrf', csrf)}
${[
  ['up', 'Up', 'Up in backlog for {title}'],
  ['down', 'Down', 'Down in backlog for {title}'],
  ['top', 'To top', 'To top in backlog for {title}'],
].map(([value, label, action]) =>
    `<button name="direction" value="${value}" aria-label="${message(action, { title: issue.title })}">${t(label)}</button>`).join('')}</form>` : ''}`,
  t('No issues yet.'));
  const guidance = t('Shared filter guidance', '');
  return `<div class="split">${panel(t('Backlog'), ordered)}
<div>${edit ? panel(t('Create issue'), form(path + '/issues', csrf, field(t('Issue title', 'Title'), 'title'), t('Create issue'))) : ''}
${panel(t('Shared filters'), (guidance ? `<p class="muted">${guidance}</p>` : '') + records(filters, filter =>
    `<a href="${path}/filters/${filter.id}">${escape(filter.name)}</a> <span class="metadata">${t(labels[filter.status])}</span>`, t('No shared filters yet.', 'No items yet.')) +
    (edit ? form(path + '/filters', csrf, field(t('Filter name', 'Name'), 'name') + statusField(), t('Save filter')) : ''))}</div></div>`;
}

function board({ issues, sprints = [], sprint, path, edit }, csrf) {
  return `<h2>${t('Board')}</h2>
${sprints.length ? `<form class="board-filter" method="get" action="${path}/board">
${select(t('Sprint scope'), 'sprint', [['', t('All work')], ...sprints.map(entry => [entry.id, entry.name])], sprint)}
<button>${t('Apply scope')}</button></form>` : ''}
<div class="board">${options(labels).map(([status, label]) => {
    const cards = issues.filter(issue => issue.status === status);
    return `<section class="lane"><h3>${label} <span class="count">(${cards.length})</span></h3>
${cards.map(issue => `<article class="card"><p class="metadata">${t('Rank')} ${issue.rank}</p><h4>${issueLink(issue)}</h4>
${edit ? form(issueUrl(issue) + '/move', csrf, (sprint ? hidden('sprint', sprint) : '') + statusField(status), t('Move')) : ''}
</article>`).join('') || `<p class="muted">${t('No issues')}</p>`}</section>`;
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
  if (!entries.length) return `<p class="muted">${t('No scheduled work yet.')}</p>`;
  let first = entries[0].start;
  let last = entries[0].finish;
  for (const { start, finish } of entries) {
    if (start < first) first = start;
    if (finish > last) last = finish;
  }
  const span = day(last) - day(first) + 1;
  return `<div class="chart-scroll" tabindex="0" role="region" aria-label="${t('Schedule timeline')}">
<div class="chart"><div class="chart-row"><strong>${t('Schedule')}</strong><div class="axis"><time>${first}</time><time>${last}</time></div></div>
${records(entries, ({ title, start, finish, color }) => `<div class="chart-row"><div><strong>${title}</strong>
<span class="metadata">${color === 'milestone' ? message('Milestone · {date}', { date: start }) : start === finish ? escape(start) : range(start, finish)}</span></div>
<div class="chart-track" aria-hidden="true"><span class="bar ${color}" style="left:${(day(start) - day(first)) / span * 100}%;width:${(day(finish) - day(start) + 1) / span * 100}%"></span></div></div>`)}
</div></div>`;
}

function gantt({ issues, milestones, dependencies, path, edit }, csrf) {
  const choices = [['', t('Select issue')], ...issues.map(issue => [issue.id, issue.title])];
  const issueById = new Map(issues.map(issue => [issue.id, issue]));
  const dependenciesList = records(dependencies, ({ predecessor_id, successor_id }) => {
    const predecessor = issueById.get(predecessor_id);
    const successor = issueById.get(successor_id);
    const conflict = predecessor.finish_date && successor.start_date && predecessor.finish_date > successor.start_date;
    return `${t('Predecessor prefix', '')}${issueLink(predecessor)} → ${t('Successor prefix', '')}${issueLink(successor)} ${conflict ? `<span class="conflict">${t('Schedule conflict')}</span>` : ''}
${edit ? form(path + '/dependencies', csrf, hidden('predecessor', predecessor_id) + hidden('successor', successor_id) +
      hidden('operation', 'remove'), t('Remove dependency')) : ''}`;
  }, t('No dependencies yet.', 'No items yet.'));
  return `${panel(t('Gantt'), timeline(issues, milestones))}
${panel(t('Issue dates'), (edit ? `<p class="metadata">${t('Enter both dates, or clear both to unschedule an issue.')}</p>` : '') + records(issues, issue => `${issueLink(issue)}
${edit ? form(issueUrl(issue) + '/schedule', csrf, dates(issue), t('Save dates'))
    : `<span class="metadata">${issue.start_date ? range(issue.start_date, issue.finish_date) : t('Unscheduled')}</span>`}`, t('No issues yet.', 'No items yet.')))}
<div class="split equal">${panel(t('Milestones'), records(milestones, entry => `${escape(entry.name)} · ${entry.due_date}
${edit ? `<details><summary>${message('Edit {name}', { name: entry.name })}</summary>
${form(path + '/milestones/' + entry.id, csrf, field(t('Milestone name', 'Name'), 'name', entry.name) +
    dateField(t('Date'), 'date', entry.due_date, true), t('Save milestone'))}
${form(path + '/milestones/' + entry.id + '/remove', csrf, '', t('Remove milestone'))}</details>` : ''}`, t('No milestones yet.', 'No items yet.')) +
  (edit ? form(path + '/milestones', csrf, field(t('Milestone name', 'Name'), 'name') + dateField(t('Date'), 'date', '', true), t('Add milestone')) : ''))}
${panel(t('Dependencies'), dependenciesList +
  (edit && issues.length > 1 ? form(path + '/dependencies', csrf,
    hidden('operation', 'add') + select(t('Predecessor'), 'predecessor', choices, '', true) +
    select(t('Successor'), 'successor', choices, '', true),
    t('Add dependency')) : ''))}</div>`;
}

function plan({ view, issues, path, edit, epics, sprints }, csrf) {
  const sprint = view === 'sprints';
  const label = sprint ? t('Sprints') : t('Epics');
  const entries = sprint ? sprints : epics;
  const guidance = !sprint && edit ? t('Epic guidance', '') : '';
  return panel(label, (guidance ? `<p class="muted">${guidance}</p>` : '') + records(entries, entry => `<h3>${escape(entry.name)}</h3>
${sprint ? `<p class="metadata">${range(entry.start_date, entry.finish_date)}</p>
<p><a href="${path}/board?sprint=${entry.id}">${t('View sprint board')}</a></p>` : ''}
${issueList(issues.filter(issue => issue[sprint ? 'sprint_id' : 'epic_id'] === entry.id), t('No issues yet.', 'No issues found.'))}`, t(sprint ? 'No sprints yet.' : 'No epics yet.', 'No items yet.'))
    + (edit ? form(path + '/' + view, csrf, field(t(sprint ? 'Sprint name' : 'Epic name', 'Name'), 'name') + (sprint ? dates({}, true) : ''), sprint ? t('Create sprint') : t('Create epic')) : ''));
}

function membership({ path, members, role }, csrf) {
  if (role !== 'owner') return panel(t('Project access'), `<p>${t('Ask the project owner to change your access.')}</p>`);
  return panel(t('Project access'), form(path + '/members', csrf,
    `<label>${t('Workspace user’s app ID')}<input name="user" required maxlength="36"></label>` + membershipField('editor'),
    t('Grant access')) + records(members, member => `${account(member.user_id)} · ${t(roles[member.role])}
${member.role === 'owner' ? '' : `<div class="membership-actions">
${form(path + '/members', csrf, hidden('user', member.user_id) + membershipField(member.role), t('Save role'))}
${form(path + '/members/' + member.user_id + '/remove', csrf,
  `<p>${t('Removing access will unassign all work items assigned to this member in this project.')}</p>`, t('Remove access'))}</div>`}`));
}

function issueDetail({ issue, comments, subtasks, epics, sprints, members, edit }, csrf) {
  const path = issueUrl(issue);
  const entryChoices = (entries, empty) => [['', t(empty, 'None')], ...entries.map(entry => [entry.id, entry.name])];
  const nameOf = (entries, id, empty) => escape(entries.find(entry => entry.id === id)?.name ?? t(empty, 'None'));
  const details = `<p class="metadata">${t('Rank')} ${issue.rank} · ${language() === 'en' ? `<strong>${escape(issue.status)}</strong> (${t(labels[issue.status])})` : `<strong>${t(labels[issue.status])}</strong>`}</p>
<p>${t('Epic')} · ${nameOf(epics, issue.epic_id, 'No epic')}</p><p>${t('Sprint')} · ${nameOf(sprints, issue.sprint_id, 'No sprint')}</p>
<p>${t('Assignee')} · ${issue.assignee_id ? account(issue.assignee_id) : t('Unassigned')}</p>
${edit ? form(path, csrf, statusField(issue.status), t('Update status')) + form(path + '/details', csrf,
  field(t('Issue title', 'Title'), 'title', issue.title) + select(t('Epic'), 'epic', entryChoices(epics, 'No epic'), issue.epic_id)
  + select(t('Sprint'), 'sprint', entryChoices(sprints, 'No sprint'), issue.sprint_id)
  + select(t('Assignee'), 'assignee', [['', t('Unassigned')], ...members.map(member =>
    [member.user_id, member.user_id + ' · ' + t(roles[member.role])])], issue.assignee_id), t('Save details')) : ''}`;
  return `<div class="split">${panel(t('Issue details'), details)}<div>
${panel(t('Subtasks'), records(subtasks, subtask => `${escape(subtask.title)} · ${subtask.done ? t('Done') : t('Incomplete subtask', 'Open')}
${edit ? form(path + '/subtasks', csrf, hidden('subtask', subtask.id) + hidden('done', !subtask.done),
    subtask.done ? t('Reopen') : t('Complete')) : ''}`, t('No subtasks yet.', 'No items yet.')) + (edit ? form(path + '/subtasks', csrf, field(t('Subtask title', 'Title'), 'title'), t('Add subtask')) : ''))}
${panel(t('Comments'), records(comments, comment => `<p class="metadata">${account(comment.author_id)}
· ${comment.created_at.toISOString().slice(0, 16).replace('T', ' ')} UTC</p><p class="plain-text">${escape(comment.body)}</p>`, t('No comments yet.', 'No items yet.'))
    + (edit ? form(path + '/comments', csrf, `<label>${t('Comment')}<textarea name="comment" required maxlength="2000"></textarea></label>`,
      t('Post comment')) : ''))}</div></div>`;
}

export function renderProject(data, csrf, display) {
  const { project, role, view, issue, filter } = data;
  const path = '/projects/' + escape(project.id);
  const context = { ...data, path, edit: role === 'owner' || role === 'editor' };
  const tabs = [['overview', t('Overview')], ['backlog', t('Backlog')], ['board', t('Board')], ['gantt', t('Gantt')], ['epics', t('Epics')],
    ['sprints', t('Sprints')], ['members', t('Access')]];
  const nav = `<p class="project-access">${issue || filter ? `<a href="${path}">${escape(project.name)}</a> · ` : ''}${roleText(role)}</p>
<nav class="tabs" aria-label="${t('Project views')}">${tabs.map(([key, label]) =>
    `<a href="${path}${key === 'backlog' ? '' : '/' + key}"${view === key ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>`;
  const sections = { overview, backlog, board, gantt, epics: plan, sprints: plan, members: membership };
  const content = issue ? issueDetail(context, csrf)
    : filter ? panel(message('Shared filter · {status}', { status: t(labels[filter.status]) }), issueList(data.issues, t('No matching issues.', 'No issues found.')))
      : sections[view](context, csrf);
  return page(issue?.title ?? filter?.name ?? project.name, nav + content, true, { display });
}
