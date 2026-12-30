// GET /context, POST /context/login, POST /context/logout. Order matters: is it on, is the
// reader signed in, and only then are filters read and notes fetched.
import { RedisError } from "../redis.js";
import { logEvent } from "./log.js";
import { BadFilter, buildContext, readFilters, readFormat, todayIn, type Format } from "./select.js";
import {
  CONTENT_SECURITY_POLICY, loginPage, messagePage, testJson, testMarkdown, testPage, toJson, toMarkdown, toPage,
} from "./render.js";
import { allowAttempt, cookie, endSession, findSession, forgetAttempts, isLocal, renewSession, startSession } from "./session.js";
import { loadSettings, recordAccess, verifyPassword, type ContextSettings } from "./settings.js";

const TYPES: Record<Format, string> = {
  html: "text/html; charset=utf-8",
  markdown: "text/plain; charset=utf-8", // browsers download text/markdown
  json: "application/json; charset=utf-8",
};
const MAX_FORM = 8 * 1024;

const respond = (body: string, format: Format, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(body, { status, headers: { "Content-Type": TYPES[format], ...headers } });

/** An error or notice in the format that was asked for. */
function message(text: string, format: Format, status: number, headers?: Record<string, string>): Response {
  const body = format === "json" ? JSON.stringify({ error: text }) : format === "markdown" ? `${text}\n` : messagePage(text);
  return respond(body, format, status, headers);
}

/** Only this page and its filters: a link can't make signing in lead anywhere else. */
export function safeNext(next: string | null): string {
  try {
    const url = new URL(next ?? "", "https://context.invalid/context");
    if (url.origin === "https://context.invalid" && url.pathname === "/context") return url.pathname + url.search;
  } catch {
    /* not a URL */
  }
  return "/context";
}

/** Forms on other sites must not be able to sign a browser in or out. */
function isOwnForm(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin" || site === "none";
  const origin = request.headers.get("origin");
  // Browsers send "null" here because of our Referrer-Policy.
  return !origin || origin === "null" || origin.replace(/^https?:\/\//, "") === request.headers.get("host");
}

async function login(request: Request, settings: ContextSettings): Promise<Response> {
  if (!isOwnForm(request)) return message("Sign in from the context page itself.", "html", 403);
  const body = await request.text();
  if (body.length > MAX_FORM) return message("Invalid credentials.", "html", 400);
  const form = new URLSearchParams(body);
  const next = safeNext(form.get("next"));
  if (!(await allowAttempt(request))) {
    return respond(loginPage(next, "Too many attempts. Try again in 15 minutes."), "html", 429, { "Retry-After": "900" });
  }
  if (!(await verifyPassword(form.get("password") ?? "", settings.passwordHash))) {
    return respond(loginPage(next, "Invalid credentials."), "html", 401);
  }
  await forgetAttempts(request);
  return new Response(null, { status: 303, headers: { Location: next, "Set-Cookie": await startSession(request, settings) } });
}

async function logout(request: Request): Promise<Response> {
  if (!isOwnForm(request)) return message("Sign out from the context page itself.", "html", 403);
  await endSession(request);
  return new Response(null, { status: 303, headers: { Location: "/context/login", "Set-Cookie": cookie(request, "", 0) } });
}

async function read(url: URL, settings: ContextSettings): Promise<Response> {
  const params = url.searchParams;
  const format = readFormat(params);
  let filters;
  try {
    filters = readFilters(params, settings.days, todayIn(settings.timezone));
  } catch (err) {
    if (err instanceof BadFilter) return message(err.message, format, 400);
    throw err;
  }
  if (!settings.live) return respond({ html: testPage, markdown: testMarkdown, json: testJson }[format](), format);
  const context = await buildContext(filters, settings);
  return respond({ html: toPage, markdown: toMarkdown, json: toJson }[format](context), format);
}

/** Someone reading, as opposed to a check for being there or a browser loading ahead. */
const isVisit = (request: Request): boolean =>
  request.method === "GET" && !["sec-purpose", "purpose", "x-moz"].some((k) => /prefetch|preview/i.test(request.headers.get(k) ?? ""));

async function route(request: Request, url: URL, action: string): Promise<Response> {
  const format = action ? "html" : readFormat(url.searchParams);
  const settings = await loadSettings();
  if (!settings.enabled) {
    logEvent("info", "context.access.disabled", request);
    return message("Context access is turned off.", format, 403);
  }

  const reading = request.method === "GET" || request.method === "HEAD";
  if (request.method === "POST" && action === "login") return login(request, settings);
  if (request.method === "POST" && action === "logout") return logout(request);
  if (!reading || action === "logout") {
    return message("Method not allowed.", format, 405, { Allow: action === "logout" ? "POST" : action ? "GET, POST" : "GET" });
  }
  if (action === "login") return respond(loginPage("/context"), "html");

  const session = await findSession(request, settings);
  if (!session) {
    return format === "html"
      ? respond(loginPage(safeNext(`/context${url.search}`)), "html", 401)
      : message("Authentication required.", format, 401);
  }
  const response = await read(url, settings);
  if (response.ok) {
    await recordAccess(Date.now()).catch(() => {}); // only for display
    const renewed = isVisit(request) ? await renewSession(request, session, settings) : null;
    if (renewed) response.headers.set("Set-Cookie", renewed);
  }
  return response;
}

export async function handleContext(request: Request): Promise<Response> {
  const url = new URL(request.url);
  // vercel.json passes the sub-page as ?action=, in case the function doesn't see the original path.
  const named = /^\/context\/(login|logout)$/.exec(url.pathname)?.[1];
  const action = named ?? (url.pathname.startsWith("/api/") ? url.searchParams.get("action") : null) ?? "";
  if (named || url.pathname.startsWith("/api/")) url.searchParams.delete("action");

  let response: Response;
  try {
    response = await route(request, url, action);
  } catch (err) {
    // Not a verdict on the session: the cookie stays, and works again when Redis does.
    if (err instanceof RedisError) logEvent("error", "context.session.redis_unavailable", request, { error: err.message });
    // The kind of error only: messages could quote what was being processed.
    else logEvent("error", "context.request.failed", request, { error: err instanceof Error ? err.name : "unknown" });
    response = message("Context temporarily unavailable.", readFormat(url.searchParams), 503);
  }
  const h = response.headers;
  h.set("Cache-Control", "private, no-store");
  h.set("CDN-Cache-Control", "no-store");
  h.set("Vary", "Cookie");
  h.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  h.set("Content-Security-Policy", CONTENT_SECURITY_POLICY);
  h.set("X-Frame-Options", "DENY");
  h.set("X-Content-Type-Options", "nosniff");
  h.set("Referrer-Policy", "no-referrer");
  h.set("Cross-Origin-Resource-Policy", "same-origin");
  if (!isLocal(request)) h.set("Strict-Transport-Security", "max-age=31536000");
  return request.method === "HEAD" ? new Response(null, response) : response;
}
