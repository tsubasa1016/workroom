import { AsyncLocalStorage } from 'node:async_hooks';
import { browserCookie, companyMode } from './auth.js';

const request = new AsyncLocalStorage();
const cookieName = companyMode ? '__Host-workroom_language' : 'pilot_language';
const supported = value => value === 'en' || value === 'zh-CN';

export function preference(header = '') {
  const matches = header.split(';').map(part => part.trim()).filter(part => part.startsWith(cookieName + '='));
  const value = matches[0]?.slice(cookieName.length + 1);
  return matches.length === 1 && supported(value) ? value : 'en';
}

export function languageCookie(value) {
  return supported(value) ? browserCookie(cookieName, value, 31536000) : null;
}

const id = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const project = new RegExp('^/projects/' + id + '(?:/(?:overview|backlog|board|gantt|epics|sprints|members|(?:issues|filters)/' + id + '))?$');
const sprint = new RegExp('^' + id + '$');

// Check the raw path before URL parsing can normalize dot segments or slashes.
export function destination(target) {
  if (!target || /[^\x21-\x7e]|[#\\]/.test(target)) return null;
  const [path] = target.split('?', 1);
  if (!['/', '/account-admin', '/profile', '/search'].includes(path) && !project.test(path)) return null;
  if (path === target) return path;
  const filter = /^\?(q|sprint)=([^&]*)$/.exec(target.slice(path.length));
  if (!filter) return null;
  const [, key, encoded] = filter;
  let value;
  try {
    value = decodeURIComponent(encoded.replaceAll('+', ' '));
  } catch {
    return null;
  }
  if (/[\x00-\x1f\x7f]/.test(value)) return null;
  if (path === '/search' && key === 'q' && value.trim().length <= 120) return target;
  return path.endsWith('/board') && key === 'sprint' && (!value || sprint.test(value)) ? target : null;
}

export function localized(header, target, render) {
  const safePage = destination(target) ?? destination(target.split('?')[0]) ?? '/';
  return request.run({ language: preference(header), target: safePage }, render);
}

export const language = () => request.getStore()?.language ?? 'en';
export const returnPage = () => request.getStore()?.target ?? '/';
export const t = (key, english = key) => language() === 'zh-CN' ? chinese.get(key) ?? english : english;

// English source messages are the keys. Only static UI text belongs here.
const chinese = new Map([
  ['Open', '待处理'],
  ['In progress', '进行中'],
  ['Done', '已完成'],
  ['Owner', '所有者'],
  ['Editor', '编辑者'],
  ['Viewer', '查看者'],
  ['View and edit work, and manage project access.', '可编辑工作项、排期和共享筛选器，还可管理项目权限、项目简介和成员显示名称。'],
  ['View and edit work.', '可编辑工作项、排期和共享筛选器。'],
  ['View project work.', '仅可查看项目内容。'],
  ['Status', '状态'],
  ['Project role', '项目角色'],
  ['Start date', '开始日期'],
  ['Finish date', '结束日期'],
  ['No items yet.', '暂无条目。'],
  ['No issues found.', '未找到工作项。'],
  ['You have no projects yet.', '暂无可访问的项目。'],
  ['Workroom dashboard', 'Workroom 仪表板'],
  ['Sign out', '退出登录'],
  ['Projects', '项目'],
  ['Create project', '创建项目'],
  ['Full name', '姓名'],
  ['Project name', '项目名称'],
  ['Filter name', '筛选器名称'],
  ['Milestone name', '里程碑名称'],
  ['Sprint name', '迭代名称'],
  ['Epic name', '史诗（Epic）名称'],
  ['Issue title', '工作项标题'],
  ['Subtask title', '子任务标题'],
  ['No shared filters yet.', '暂无共享筛选器。'],
  ['No milestones yet.', '暂无里程碑。'],
  ['No dependencies yet.', '暂无依赖关系。'],
  ['No sprints yet.', '暂无迭代。'],
  ['No epics yet.', '暂无史诗（Epic）。'],
  ['No subtasks yet.', '暂无子任务。'],
  ['No comments yet.', '暂无评论。'],
  ['Search issues', '搜索工作项'],
  ['Search by issue title', '按工作项标题搜索'],
  ['Your profile', '个人资料'],
  ['Account', '账户'],
  ['Unavailable', '不可用'],
  ['Assigned unfinished work', '我的未完成工作项'],
  ['No unfinished work is assigned to you.', '暂无分配给我的未完成工作项。'],
  ['Project brief', '项目简介'],
  ['Save brief', '保存简介'],
  ['Issue progress', '工作项进度'],
  ['No issues yet.', '暂无工作项。'],
  ['Needs attention', '需要关注'],
  ['Overdue · {date}', '已逾期 · {date}'],
  ['Unassigned', '未分配'],
  ['No issues need attention.', '暂无需要关注的工作项。'],
  ['Milestones', '里程碑'],
  ['No upcoming milestones.', '今天及以后暂无里程碑。'],
  ['No past milestones.', '今天之前暂无里程碑。'],
  ['Project roster', '项目成员'],
  ['No display label', '未设置成员显示名称'],
  ['You', '您'],
  ['Save display label', '保存成员显示名称'],
  ['Up', '上移'],
  ['Down', '下移'],
  ['To top', '置顶'],
  ['Backlog', '待办列表'],
  ['Create issue', '创建工作项'],
  ['No matching issues.', '暂无符合筛选条件的工作项。'],
  ['Shared filters', '共享筛选器'],
  ['Save filter', '保存筛选器'],
  ['Sprint scope', '迭代范围'],
  ['All work', '全部工作项'],
  ['Move', '更改状态'],
  ['Milestone · {date}', '里程碑 · {date}'],
  ['{start} to {finish}', '{start} 至 {finish}'],
  ['Select issue', '选择工作项'],
  ['Remove dependency', '移除依赖关系'],
  ['Gantt', '甘特图'],
  ['Issue dates', '工作项排期'],
  ['Save dates', '保存排期'],
  ['Unscheduled', '未排期'],
  ['Date', '日期'],
  ['Save milestone', '保存里程碑'],
  ['Remove milestone', '移除里程碑'],
  ['Add milestone', '添加里程碑'],
  ['Dependencies', '依赖关系'],
  ['Predecessor', '前置工作项'],
  ['Successor', '后续工作项'],
  ['Add dependency', '添加依赖关系'],
  ['Sprint', '迭代'],
  ['Epic', '史诗（Epic）'],
  ['Sprints', '迭代'],
  ['Epics', '史诗（Epic）'],
  ['Create sprint', '创建迭代'],
  ['Create epic', '创建史诗（Epic）'],
  ['Project access', '项目权限'],
  ['Grant access', '授予权限'],
  ['Save role', '保存角色'],
  ['Remove access', '撤销访问权限'],
  ['None', '无'],
  ['Update status', '更新状态'],
  ['Assignee', '负责人'],
  ['Save details', '保存详情'],
  ['Issue details', '工作项详情'],
  ['Subtasks', '子任务'],
  ['Reopen', '重新打开'],
  ['Complete', '完成'],
  ['Add subtask', '添加子任务'],
  ['Comments', '评论'],
  ['Post comment', '发表评论'],
  ['Overview', '概览'],
  ['Board', '看板'],
  ['Access', '权限'],
  ['Shared filter · {status}', '共享筛选器 · {status}'],
  ['Workspace user', '工作区用户'],
  ['Account administration', '账户管理'],
  ['Sign in with Keycloak', '使用 Keycloak 登录'],
  ['Skip to content', '跳至正文'],
  ['Workspace', '工作区'],
  ['Dashboard', '仪表板'],
  ['Search', '搜索'],
  ['Welcome, {name}', '欢迎，{name}'],
  ['Account administration instructions', '账户管理说明'],
  ['Create and own projects. Access to shared projects depends on your project role.', '您可以创建项目并成为项目所有者。您在共享项目中的权限由项目角色决定。'],
  ['Your app ID', '您的应用 ID'],
  ['Enter a title to search your projects.', '输入工作项标题进行搜索。'],
  ['Sign-in username', '登录用户名'],
  ['App ID', '应用 ID'],
  ['Sign out and sign in again to refresh your profile details.', '请退出后重新登录以刷新个人资料。'],
  ['No project brief yet.', '暂无项目简介。'],
  ['Brief', '简介'],
  ['This list shows at most ten matching issues.', '最多显示 10 个已逾期或未分配负责人的未完成工作项。'],
  ['Upcoming milestones', '今天及以后的里程碑'],
  ['Past milestones', '日期已过的里程碑'],
  ['Edit display label', '编辑成员显示名称'],
  ['Project display label', '成员显示名称'],
  ['Rank', '排序位置'],
  ['Apply scope', '应用筛选'],
  ['No issues', '暂无工作项'],
  ['No scheduled work yet.', '暂无排期。'],
  ['Schedule timeline', '项目时间轴'],
  ['Schedule', '排期'],
  ['Schedule conflict', '排期冲突'],
  ['Enter both dates, or clear both to unschedule an issue.', '请同时填写开始日期和结束日期。清空这两个日期并保存即可取消排期。'],
  ['Edit {name}', '编辑“{name}”'],
  ['View sprint board', '查看迭代看板'],
  ['Ask the project owner to change your access.', '请联系项目所有者更改您的权限。'],
  ['Workspace user’s app ID', '工作区用户的应用 ID'],
  ['Comment', '评论'],
  ['Project views', '项目视图'],
  ['Language', '语言'],
  ['Plan and track projects in one shared workspace.', '在共享工作区中规划和跟踪项目。'],
  ['Return to Workroom', '返回 Workroom'],
  ['Invalid request', '请求无效'],
  ['Sign in required', '请先登录'],
  ['Request denied', '请求已被拒绝'],
  ['Page unavailable', '页面不可用'],
  ['Method unavailable', '不支持此请求方法'],
  ['Request too large', '提交的内容过大'],
  ['Unsupported form format', '不支持的表单格式'],
  ['Service unavailable', '服务暂时不可用'],
  ['{percent}% complete', '已完成 {percent}%'],
  ['Up in backlog for {title}', '将“{title}”上移'],
  ['Down in backlog for {title}', '将“{title}”下移'],
  ['To top in backlog for {title}', '将“{title}”置顶'],
  ['Open the {console} and sign in with an operator account.', '打开{console}，使用运维账户登录。'],
  ['Keycloak Admin Console', 'Keycloak 管理控制台'],
  ['Switch to the {realm} realm. Under Users, create or manage accounts and set credentials. Project owners manage project access inside Workroom.', '切换到 {realm} 域。在“用户”（Users）中创建或管理账户并设置凭据。项目所有者在 Workroom 中管理项目权限。'],
  ['Manage your own credentials in the {console}.', '您可以在{console}中管理自己的凭据。'],
  ['Keycloak Account Console', 'Keycloak 账户控制台'],
  ['Switch to the pilot realm. Under Users, create or manage pilot accounts and set credentials. Users sign in to Workroom with their pilot account. Project owners manage project access inside Workroom.', '切换到 pilot 域。在“用户”（Users）中创建或管理账户并设置凭据。用户使用该域中的账户登录 Workroom。项目所有者在 Workroom 中管理项目权限。'],
]);
