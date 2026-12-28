import { destination, language, languageCookie, localized, t } from './i18n.js';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import {
  appOrigin, issuer, idpOrigin, realm, companyMode, beginLogin, browserCookie, cookieToken, csrfToken, digest, finishLogin,
  randomToken, validCsrf, validOrigin,
} from './auth.js';
import {
  assignedWork, consumeAttempt, createProject, currentSession, home, HttpError,
  saveAttempt, searchIssues, signIn, signOut, userDisplay,
} from './store.js';
import { accountAdminPage, form, homePage, page, profilePage, searchPage } from './ui.js';
import { readProject, required, uuid, writeProject } from './workroom.js';

const stylesheet = await readFile(new URL('./workroom.css', import.meta.url));
const adminConsole = new URL('/admin/master/console/', issuer).href;
const accountConsole = issuer + '/account/';
const sessionCookie = companyMode ? '__Host-workroom_session' : 'pilot_session';
const attemptCookie = companyMode ? '__Host-workroom_login' : 'pilot_login';
const host = new URL(appOrigin).host;
const projectRoute = /^\/projects\/([a-f0-9-]+)(?:\/([a-z]+)(?:\/([a-f0-9-]+)(?:\/([a-z]+))?)?)?$/;
const maxBody = 32 * 1024;

function html(res, content, status = 200) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(content);
}

function redirect(res, location) {
  res.writeHead(303, { Location: location });
  res.end();
}

async function readForm(req) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/x-www-form-urlencoded') {
    throw new HttpError(415);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBody) throw new HttpError(413);
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

async function optionalDisplay(actor, lookup) {
  return await lookup(actor).catch(() => null) ?? {};
}

async function handle(req, res, navigation, { currentSession, userDisplay, readProject }) {
  if ((companyMode && req.headersDistinct.host?.length !== 1) || req.headers.host !== host || !req.url.startsWith('/') || req.url.startsWith('//')) throw new HttpError(400);
  const url = new URL(req.url, appOrigin);
  if (url.origin !== appOrigin) throw new HttpError(400);
  const { pathname } = url;
  if (pathname !== '/callback') res.setHeader('Referrer-Policy', 'same-origin');
  const post = req.method === 'POST';
  if (req.method !== 'GET' && !post) throw new HttpError(405);
  if (!post && pathname === '/workroom.css') {
    res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
    return res.end(stylesheet);
  }
  if (post && (!validOrigin(req.headers.origin) || (companyMode && req.headersDistinct.origin?.length !== 1))) throw new HttpError(403);
  // Like login, this preference is available before a session exists.
  if (post && pathname === '/language') {
    const fields = await readForm(req);
    const preference = languageCookie(fields.get('language'));
    const target = destination(fields.get('returnTo'));
    if (req.url !== '/language' || fields.size !== 2 || !preference || !target) throw new HttpError(400);
    res.setHeader('Set-Cookie', preference);
    return redirect(res, target);
  }
  const cookie = cookieToken(req.headers.cookie, sessionCookie);
  const sessionDigest = cookie && digest(cookie);

  if (post && pathname === '/login') {
    await readForm(req);
    const attempt = await beginLogin();
    attempt.url.searchParams.set('ui_locales', language());
    const browser = randomToken();
    await saveAttempt(digest(browser), attempt);
    res.setHeader('Set-Cookie', browserCookie(attemptCookie, browser, 300));
    return redirect(res, attempt.url.href);
  }
  if (!post && pathname === '/callback') {
    res.setHeader('Set-Cookie', browserCookie(attemptCookie, '', 0));
    const browser = cookieToken(req.headers.cookie, attemptCookie);
    const attempt = browser && await consumeAttempt(digest(browser));
    if (!attempt) throw new HttpError(400);
    let login;
    try {
      login = await finishLogin(url, attempt);
    } catch {
      throw new HttpError(400);
    }
    const nextSession = randomToken();
    await signIn(login, digest(nextSession), sessionDigest);
    res.setHeader('Set-Cookie', [
      browserCookie(attemptCookie, '', 0), browserCookie(sessionCookie, nextSession, 28800),
    ]);
    return redirect(res, '/');
  }

  if (!post && pathname === '/account-admin') {
    // Public instructions remain available even if session lookup is unavailable.
    let display;
    try {
      const actor = sessionDigest && await currentSession(sessionDigest);
      if (actor) display = await optionalDisplay(actor, userDisplay);
    } catch {
      console.error('Account help identity unavailable.');
    }
    return html(res, accountAdminPage(adminConsole, accountConsole, realm, companyMode, display));
  }

  const actor = await currentSession(sessionDigest);
  if (!actor) {
    if (!post && pathname === '/') return html(res, page('Workroom',
      `<section class="panel welcome"><p>${t('Plan and track projects in one shared workspace.')}</p>
${form('/login', null, '', t('Sign in with Keycloak'))}</section>`));
    throw new HttpError(401);
  }

  // A verified session gets neutral navigation even when form validation fails.
  navigation.display = {};
  const fields = post ? await readForm(req) : null;
  if (post && (fields.getAll('csrf').length !== 1 || !validCsrf(cookie, fields.get('csrf')))) {
    throw new HttpError(403);
  }
  // Successful writes redirect without rendering.
  if (post) navigation.actor = actor;
  else navigation.display = await optionalDisplay(actor, userDisplay);
  const { display } = navigation;
  const csrf = csrfToken(cookie);
  if (!post && pathname === '/profile') {
    const [projects, issues] = await Promise.all([home(actor), assignedWork(actor)]);
    return html(res, profilePage(actor, csrf, display, projects, issues));
  }
  if (!post && (pathname === '/' || pathname === '/search')) {
    const queries = url.searchParams.getAll('q');
    const search = (queries[0] ?? '').trim();
    if (queries.length > 1 || search.length > 120 || search.includes('\0')) throw new HttpError(400);
    if (pathname === '/search') {
      const issues = await searchIssues(actor, search);
      return html(res, searchPage(search, issues, display));
    }
    if (queries.length) return redirect(res, '/search?' + new URLSearchParams({ q: search }));
    const projects = await home(actor);
    return html(res, homePage(actor, csrf, projects, display));
  }
  if (post && pathname === '/logout') {
    const pending = cookieToken(req.headers.cookie, attemptCookie);
    await signOut(sessionDigest, pending && digest(pending));
    res.setHeader('Set-Cookie', [browserCookie(sessionCookie, '', 0), browserCookie(attemptCookie, '', 0)]);
    return redirect(res, '/');
  }
  if (post && pathname === '/projects') {
    const project = await createProject(actor, required(fields, 'name'));
    return redirect(res, '/projects/' + project + '/overview');
  }

  const route = projectRoute.exec(pathname);
  if (!route) throw new HttpError(404);
  const [, id, resource, item, action] = route;
  if (!uuid.test(id) || (item && !uuid.test(item)) || (action && !post)) {
    throw new HttpError(404);
  }
  return post
    ? redirect(res, await writeProject(actor, id, resource, item, action, fields))
    : html(res, await readProject(actor, id, resource, item, action, csrf, url.searchParams, display));
}

const errorMessages = {
  400: 'Invalid request', 401: 'Sign in required', 403: 'Request denied', 404: 'Page unavailable',
  405: 'Method unavailable', 413: 'Request too large', 415: 'Unsupported form format', 503: 'Service unavailable',
};

export async function respond(req, res, reads = { currentSession, userDisplay, readProject }) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'self'; style-src-attr 'unsafe-inline'; form-action 'self' ${idpOrigin}; frame-ancestors 'none'; base-uri 'none'`);
  const navigation = {};
  try {
    await handle(req, res, navigation, reads);
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 503;
    if (status === 503) console.error('Pilot request failed.');
    if (!res.headersSent) {
      const message = t(errorMessages[status]);
      let display = navigation.display;
      if (navigation.actor && status !== 503) {
        display = await optionalDisplay(navigation.actor, reads.userDisplay);
      }
      html(res, page(message, `<p><a href="/">${t('Return to Workroom')}</a></p>`, false, { display }), status);
    } else {
      res.end();
    }
  }
}

if (import.meta.main) {
  const server = createServer({ requestTimeout: 15000 }, (req, res) =>
    localized(req.headers.cookie, req.method === 'GET' ? req.url : '/', () => respond(req, res)));

  server.on('error', () => {
    console.error('Pilot listener failed.');
    process.exit(1);
  });
  if (!/^[a-f0-9]{64}$/.test(process.env.PGPASSWORD ?? '')) {
    console.error('Pilot database credentials are missing or invalid.');
    process.exit(1);
  }
  if (companyMode && process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    console.error('Company OIDC requires TLS verification.');
    process.exit(1);
  }
  server.listen(4327, '0.0.0.0');
}
