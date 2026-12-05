const SESSION_COOKIE = "__Host-site_session";
const LOGIN_CSRF_COOKIE = "__Host-site_csrf";
const SESSION_SECONDS = 8 * 60 * 60;
const LOGIN_CSRF_SECONDS = 10 * 60;
const MAX_LOGIN_BODY_BYTES = 2048;
const encoder = new TextEncoder();

export async function onRequest({ request, env, next }) {
  const configError = validateConfig(env);
  if (configError) return textResponse(configError, 503);

  const url = new URL(request.url);
  if (url.pathname === "/__auth/login") {
    if (request.method === "GET") return loginPage(200, "", env);
    if (request.method === "POST") return handleLogin(request, env);
    return textResponse("Method not allowed", 405, { Allow: "GET, POST" });
  }

  if (url.pathname === "/__auth/logout") {
    if (!await hasValidSession(request, env)) return redirect("/__auth/login");
    if (request.method === "GET") return logoutPage();
    if (request.method === "POST") {
      if (!isSameOrigin(request)) return textResponse("Forbidden", 403);
      return redirect("/__auth/login", {
        "Set-Cookie": `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
      });
    }
    return textResponse("Method not allowed", 405, { Allow: "GET, POST" });
  }

  if (!await hasValidSession(request, env)) return redirect("/__auth/login");

  const response = await next();
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store, max-age=0");
  headers.set("Pragma", "no-cache");
  headers.set("Vary", appendVary(headers.get("Vary"), "Cookie"));
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function validateConfig(env) {
  if (!env.SITE_USERNAME || !env.SITE_PASSWORD) {
    return "Site authentication is not configured.";
  }
  if (!env.SESSION_SECRET || encoder.encode(env.SESSION_SECRET).length < 32) {
    return "Session signing secret must contain at least 32 bytes.";
  }
  return null;
}

async function handleLogin(request, env) {
  const contentType = request.headers.get("Content-Type") || "";
  if (contentType.split(";")[0].trim().toLowerCase() !== "application/x-www-form-urlencoded") {
    return textResponse("Unsupported media type", 415);
  }

  const body = await readBoundedBody(request, MAX_LOGIN_BODY_BYTES);
  if (body === null) return textResponse("Request too large", 413);
  const form = new URLSearchParams(new TextDecoder().decode(body));
  const csrfToken = form.get("csrf");
  if (!await hasValidLoginCsrfToken(csrfToken, request, env.SESSION_SECRET)) {
    return loginPage(403, "Форма устарела или запрос не прошёл проверку. Обновите страницу и попробуйте снова.", env);
  }
  const origin = request.headers.get("Origin");
  if (origin && origin !== "null" && !isSameOrigin(request) && !isLocalOriginAlias(origin, request.url)) {
    return textResponse("Forbidden", 403);
  }

  const username = form.get("username") || "";
  const password = form.get("password") || "";
  if (username.length > 256 || password.length > 1024) {
    return loginPage(400, "Слишком длинные данные.", env);
  }

  const [usernameMatches, passwordMatches] = await Promise.all([
    constantTimeTextEqual(username, env.SITE_USERNAME),
    constantTimeTextEqual(password, env.SITE_PASSWORD),
  ]);
  if (!usernameMatches || !passwordMatches) {
    return loginPage(401, "Неверный логин или пароль.", env);
  }

  const now = Math.floor(Date.now() / 1000);
  const payload = {
    exp: now + SESSION_SECONDS,
    iat: now,
    nonce: bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16))),
    v: 1,
  };
  const token = await signToken(payload, env.SESSION_SECRET);
  return redirect("/", {
    "Set-Cookie": `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${SESSION_SECONDS}; HttpOnly; Secure; SameSite=Lax`,
  });
}

async function readBoundedBody(request, maxBytes) {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();

  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

async function hasValidSession(request, env) {
  const cookieHeader = request.headers.get("Cookie") || "";
  const cookie = cookieHeader.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${SESSION_COOKIE}=`));
  if (!cookie) return false;

  const token = cookie.slice(SESSION_COOKIE.length + 1);
  if (token.length > 1024) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;

  const payload = await verifySignedToken(token, env.SESSION_SECRET);
  if (!payload) return false;
  const now = Math.floor(Date.now() / 1000);
  return payload.v === 1
    && Number.isInteger(payload.iat)
    && Number.isInteger(payload.exp)
    && payload.iat <= now + 60
    && payload.exp > now
    && payload.exp - payload.iat <= SESSION_SECONDS
    && typeof payload.nonce === "string";
}

async function hasValidLoginCsrfToken(token, request, secret) {
  if (typeof token !== "string" || token.length > 1024) return false;
  const cookieHeader = request.headers.get("Cookie") || "";
  const csrfCookie = cookieHeader.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${LOGIN_CSRF_COOKIE}=`));
  if (!csrfCookie) return false;
  const cookieToken = csrfCookie.slice(LOGIN_CSRF_COOKIE.length + 1);
  if (!constantTimeStringEqual(token, cookieToken)) return false;

  const payload = await verifySignedToken(token, secret);
  if (!payload || payload.v !== 1 || payload.purpose !== "login" || typeof payload.nonce !== "string") {
    return false;
  }
  const now = Math.floor(Date.now() / 1000);
  return Number.isInteger(payload.iat)
    && Number.isInteger(payload.exp)
    && payload.iat <= now + 60
    && payload.exp > now
    && payload.exp - payload.iat <= 10 * 60;
}

async function verifySignedToken(token, secret) {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  try {
    const payloadBytes = base64UrlToBytes(parts[0]);
    const signature = base64UrlToBytes(parts[1]);
    const payload = JSON.parse(new TextDecoder().decode(payloadBytes));
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const valid = await crypto.subtle.verify("HMAC", key, signature, encoder.encode(parts[0]));
    return valid && payload && typeof payload === "object" ? payload : null;
  } catch {
    return null;
  }
}

async function signToken(payload, secret) {
  const encodedPayload = bytesToBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(encodedPayload));
  return `${encodedPayload}.${bytesToBase64Url(new Uint8Array(signature))}`;
}

async function constantTimeTextEqual(left, right) {
  const [leftHash, rightHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(left)),
    crypto.subtle.digest("SHA-256", encoder.encode(right)),
  ]);
  const leftBytes = new Uint8Array(leftHash);
  const rightBytes = new Uint8Array(rightHash);
  let difference = 0;
  for (let index = 0; index < leftBytes.length; index += 1) {
    difference |= leftBytes[index] ^ rightBytes[index];
  }
  return difference === 0;
}

async function constantTimeStringEqual(left, right) {
  const [leftHash, rightHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(left)),
    crypto.subtle.digest("SHA-256", encoder.encode(right)),
  ]);
  const leftBytes = new Uint8Array(leftHash);
  const rightBytes = new Uint8Array(rightHash);
  let difference = 0;
  for (let index = 0; index < leftBytes.length; index += 1) {
    difference |= leftBytes[index] ^ rightBytes[index];
  }
  return difference === 0;
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("Invalid base64url");
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function isSameOrigin(request) {
  return request.headers.get("Origin") === new URL(request.url).origin;
}

function isLocalOriginAlias(origin, requestUrl) {
  try {
    const supplied = new URL(origin);
    const request = new URL(requestUrl);
    const isLoopback = (hostname) => hostname === "localhost"
      || hostname === "127.0.0.1"
      || hostname === "[::1]";
    return supplied.protocol === request.protocol
      && supplied.port === request.port
      && isLoopback(supplied.hostname)
      && isLoopback(request.hostname);
  } catch {
    return false;
  }
}

function appendVary(existing, value) {
  const values = (existing || "").split(",").map((item) => item.trim()).filter(Boolean);
  if (!values.some((item) => item.toLowerCase() === value.toLowerCase())) values.push(value);
  return values.join(", ");
}

async function loginPage(status = 200, message = "", env) {
  const alert = message ? `<p class="error" role="alert">${message}</p>` : "";
  const now = Math.floor(Date.now() / 1000);
  const csrf = await signToken({
    exp: now + LOGIN_CSRF_SECONDS,
    iat: now,
    nonce: bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16))),
    purpose: "login",
    v: 1,
  }, env.SESSION_SECRET);
  return htmlResponse(`<!doctype html>
<html lang="ru"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#f6f4ef"><title>Вход — Анна Волкова</title>
  <style>
    :root{color-scheme:light;--paper:#f6f4ef;--ink:#20231f;--muted:#777a72;--accent:#c94f35;--line:#dedbd3;font-family:"DM Sans",Arial,sans-serif}
    *{box-sizing:border-box}body{min-width:320px;min-height:100svh;margin:0;background:var(--paper);color:var(--ink)}
    main{display:grid;min-height:100svh;place-items:center;padding:24px}.card{width:min(100%,420px);padding:38px;background:#fffefa;border:1px solid #e6e2d9;box-shadow:0 24px 70px #2a25171a}
    .mark{font-family:Arial,sans-serif;font-size:24px;font-weight:800;letter-spacing:-1.5px}.mark span{color:var(--accent)}
    h1{margin:34px 0 8px;font-size:30px;letter-spacing:-1.2px}.hint{margin:0 0 26px;color:var(--muted);font-size:14px}
    label{display:block;margin:18px 0 7px;font-size:13px;font-weight:600}input{width:100%;height:48px;padding:0 12px;border:1px solid var(--line);border-radius:3px;background:#fff;font:inherit}
    input:focus{outline:3px solid #c94f3533;border-color:var(--accent)}button{width:100%;min-height:50px;margin-top:24px;border:1px solid var(--ink);border-radius:3px;background:var(--ink);color:#fff;font:inherit;font-weight:600;cursor:pointer}
    button:focus-visible{outline:3px solid var(--accent);outline-offset:3px}.error{padding:10px 12px;background:#fae9e5;color:#8e3424;font-size:13px}
  </style>
</head><body><main><section class="card" aria-labelledby="title">
  <a class="mark" href="/" aria-label="Анна Волкова">АВ<span>.</span></a>
  <h1 id="title">Вход на сайт</h1><p class="hint">Введите общий логин и пароль, чтобы продолжить.</p>
  ${alert}
  <form method="post" action="/__auth/login">
    <input type="hidden" name="csrf" value="${csrf}">
    <label for="username">Логин</label><input id="username" name="username" autocomplete="username" required autofocus>
    <label for="password">Пароль</label><input id="password" name="password" type="password" autocomplete="current-password" required>
    <button type="submit">Войти</button>
  </form>
</section></main></body></html>`, status, {
    "Set-Cookie": `${LOGIN_CSRF_COOKIE}=${csrf}; Path=/; Max-Age=${LOGIN_CSRF_SECONDS}; HttpOnly; Secure; SameSite=None`,
  });
}

function logoutPage() {
  return htmlResponse(`<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Выход — Анна Волкова</title>
<style>body{min-height:100svh;margin:0;display:grid;place-items:center;padding:24px;background:#f6f4ef;color:#20231f;font:16px Arial,sans-serif}.card{width:min(100%,400px);padding:32px;background:#fffefa;border:1px solid #dedbd3}button{padding:13px 18px;border:0;background:#20231f;color:#fff;font:600 14px Arial,sans-serif;cursor:pointer}</style>
</head><body><main class="card"><h1>Выйти из сайта?</h1><p>Текущая сессия будет завершена на этом устройстве.</p><form method="post" action="/__auth/logout"><button type="submit">Выйти</button></form></main></body></html>`);
}

function htmlResponse(body, status = 200, extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

function textResponse(body, status, extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

function redirect(location, extraHeaders = {}) {
  return new Response(null, {
    status: 303,
    headers: { Location: location, "Cache-Control": "no-store", ...extraHeaders },
  });
}
