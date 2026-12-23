const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const express = require("express");
const session = require("express-session");
const connectPgSimple = require("connect-pg-simple");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
const bcrypt = require("bcryptjs");
const sharp = require("sharp");
const { Pool } = require("pg");

require("dotenv").config();

const app = express();
const PgSession = connectPgSimple(session);
const port = Number(process.env.PORT || 3000);
const production = process.env.NODE_ENV === "production";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL must be configured.");
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  throw new Error("SESSION_SECRET must contain at least 32 characters.");
}

if (production) app.set("trust proxy", 1);
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : undefined,
  max: 10,
});

const availableFonts = [
  "DM Sans",
  "Inter",
  "Lato",
  "Manrope",
  "Merriweather",
  "Montserrat",
  "Nunito Sans",
  "Playfair Display",
  "Poppins",
  "Roboto",
  "Source Sans 3",
  "Source Serif 4",
  "Space Grotesk",
  "Lora",
];

const contentTables = {
  pages: {
    columns: ["id", "slug", "title", "eyebrow", "content", "image_url", "updated_at"],
    editable: ["slug", "title", "eyebrow", "content", "image_url"],
    required: ["slug", "title"],
    order: "slug ASC",
  },
  departments: {
    columns: ["id", "name", "description", "image_url", "leader_name", "leader_title", "contact_email", "contact_phone", "activities", "sort_order", "is_active", "created_at", "updated_at"],
    editable: ["name", "description", "image_url", "leader_name", "leader_title", "contact_email", "contact_phone", "activities", "sort_order", "is_active"],
    required: ["name"],
    order: "sort_order ASC, name ASC",
  },
  events: {
    columns: ["id", "department_id", "title", "description", "event_date", "start_time", "venue", "image_url", "registration_url", "status", "created_at", "updated_at"],
    editable: ["department_id", "title", "description", "event_date", "start_time", "venue", "image_url", "registration_url", "status"],
    required: ["title", "event_date"],
    order: "event_date ASC",
  },
  sermons: {
    columns: ["id", "title", "description", "speaker", "category", "video_url", "thumbnail_url", "published_at", "status", "created_at", "updated_at"],
    editable: ["title", "description", "speaker", "category", "video_url", "thumbnail_url", "published_at", "status"],
    required: ["title"],
    order: "published_at DESC",
  },
  contact_details: {
    columns: ["id", "label", "value", "updated_at"],
    editable: ["label", "value"],
    required: ["label"],
    order: "label ASC",
  },
  social_links: {
    columns: ["id", "platform", "url", "updated_at"],
    editable: ["platform", "url"],
    required: ["platform"],
    order: "platform ASC",
  },
  giving_details: {
    columns: ["id", "method", "instructions", "details", "sort_order", "updated_at"],
    editable: ["method", "instructions", "details", "sort_order"],
    required: ["method"],
    order: "sort_order ASC",
  },
  media_assets: {
    columns: ["id", "title", "description", "filename", "mime_type", "size_bytes", "uploaded_by", "created_at"],
    editable: ["title", "description"],
    required: ["title"],
    order: "created_at DESC",
  },
  department_media: {
    columns: ["id", "department_id", "title", "description", "media_type", "media_url", "thumbnail_url", "sort_order", "status", "created_at", "updated_at"],
    editable: ["department_id", "title", "description", "media_type", "media_url", "thumbnail_url", "sort_order", "status"],
    required: ["title", "media_type", "media_url"],
    order: "department_media.sort_order ASC, department_media.created_at DESC",
  },
  contact_messages: {
    columns: ["id", "name", "email", "subject", "message", "created_at"],
    editable: [],
    required: [],
    order: "created_at DESC",
  },
};

function publicUrl(value, allowLocalImage = false) {
  if (!value) return true;
  if (allowLocalImage && /^\/(?:images|api\/media)\/[A-Za-z0-9._-]+$/.test(value)) return true;
  try {
    if (/[\u0000-\u0020"'()<>{}\\]/.test(value)) return false;
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function sanitizeFields(body, fields, requiredFields) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "Provide a JSON object." };
  }
  const values = {};
  for (const field of fields) {
    if (body[field] === undefined) continue;
    const value = body[field];
    if (field === "department_id") {
      if (value === "" || value === null) {
        values[field] = null;
        continue;
      }
      if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
        return { error: "Choose a valid department." };
      }
      values[field] = value;
      continue;
    }
    if (field === "is_active") {
      if (value !== true && value !== false && value !== "true" && value !== "false") {
        return { error: "Department visibility must be active or hidden." };
      }
      values[field] = value === true || value === "true";
      continue;
    }
    if (field === "sort_order") {
      const number = Number(value);
      if (!Number.isInteger(number) || number < 0 || number > 10000) {
        return { error: "Sort order must be a whole number between 0 and 10000." };
      }
      values[field] = number;
      continue;
    }
    if (typeof value !== "string" && !(value instanceof Date)) {
      return { error: `${field} must be a string.` };
    }
    const text = value instanceof Date ? value.toISOString().slice(0, 10) : value.trim();
    if (text.length > 12000) return { error: `${field} is too long.` };
    if (["image_url", "registration_url", "video_url", "thumbnail_url", "media_url", "url"].includes(field) && !publicUrl(text, ["image_url", "media_url"].includes(field))) {
      return { error: `${field} must be a valid HTTP or HTTPS URL${field === "image_url" ? " or a site image path" : ""}.` };
    }
    if (field === "contact_email" && text && !validEmail(text)) {
      return { error: "Enter a valid contact email address." };
    }
    if (field === "status" && !["published", "draft"].includes(text)) {
      return { error: "Status must be published or draft." };
    }
    if (field === "media_type" && !["image", "video"].includes(text)) {
      return { error: "Media type must be image or video." };
    }
    if (field === "event_date" || field === "published_at") {
      if (text) {
        const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
        const date = match && new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
        if (!match || date.toISOString().slice(0, 10) !== text) return { error: `${field} must be a valid date in YYYY-MM-DD format.` };
      }
    }
    values[field] = text;
  }
  for (const field of requiredFields) {
    if (values[field] !== undefined && !values[field]) return { error: `${field} is required.` };
  }
  if (Object.keys(values).length === 0) return { error: "No editable fields were provided." };
  return { values };
}

function profile(admin) {
  return { id: admin.id, name: admin.name, email: admin.email, phone: admin.phone, role: admin.role, status: admin.status };
}

async function writeAudit(admin, action, targetType, targetId = "") {
  await pool.query(
    "INSERT INTO audit_logs (administrator_id, administrator_email, action, target_type, target_id) VALUES ($1, $2, $3, $4, $5)",
    [admin.id, admin.email, action, targetType, String(targetId)],
  );
}

function sameOriginGuard(req, res, next) {
  const origin = req.get("Origin");
  if (origin && process.env.APP_ORIGIN) {
    try {
      if (new URL(origin).origin !== new URL(process.env.APP_ORIGIN).origin) {
        return res.status(403).json({ error: "This request did not come from the configured website." });
      }
    } catch {
      return res.status(403).json({ error: "The configured website origin is invalid." });
    }
  }
  next();
}

function csrfGuard(req, res, next) {
  sameOriginGuard(req, res, () => {
    if (!req.session.csrfToken) {
      return res.status(403).json({ error: "Your session has expired. Refresh the page and try again." });
    }
    const token = req.get("X-CSRF-Token");
    if (!token || token !== req.session.csrfToken) {
      return res.status(403).json({ error: "Your session has expired. Refresh the page and try again." });
    }
    next();
  });
}

async function requireAdmin(req, res, next) {
  try {
    if (!req.session.adminId) return res.status(401).json({ error: "Administrator sign-in required." });
    const { rows } = await pool.query(
      "SELECT id, name, email, phone, role, status FROM administrators WHERE id = $1",
      [req.session.adminId],
    );
    if (!rows[0] || rows[0].status !== "active") {
      req.session.destroy(() => {});
      return res.status(401).json({ error: "This administrator account is no longer active." });
    }
    req.admin = rows[0];
    next();
  } catch (error) {
    next(error);
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.admin.role)) return res.status(403).json({ error: "You do not have permission to perform this action." });
    next();
  };
}

app.disable("x-powered-by");
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", "data:", "https://images.unsplash.com", "https://i.ytimg.com"],
      mediaSrc: ["'self'", "https://www.youtube.com", "https://youtube.com", "https://youtu.be", "https://vimeo.com", "https://player.vimeo.com"],
      frameSrc: ["'self'", "https://www.youtube.com", "https://youtube.com", "https://www.youtube-nocookie.com", "https://player.vimeo.com", "https://www.google.com", "https://maps.google.com"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
      scriptSrc: ["'self'"],
      connectSrc: ["'self'"],
      upgradeInsecureRequests: production ? [] : null,
    },
  },
  crossOriginEmbedderPolicy: false,
}));
app.use(express.json({ limit: "1mb" }));
app.use(session({
  store: new PgSession({ pool, tableName: "user_sessions", createTableIfMissing: true }),
  name: "cop_session",
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: production,
    sameSite: "lax",
    maxAge: 1000 * 60 * 60 * 8,
  },
}));
app.use(express.static(path.join(__dirname, "public"), { index: false, maxAge: production ? "1d" : 0 }));

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many sign-in attempts. Please wait a few minutes and try again." },
});
const contactLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many messages were submitted. Please try again later." },
});

app.get("/health", async (_req, res, next) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok" });
  } catch (error) {
    next(error);
  }
});

app.get("/api/auth/csrf", (req, res) => {
  if (!req.session.csrfToken) req.session.csrfToken = randomUUID();
  res.json({ csrfToken: req.session.csrfToken });
});

app.post("/api/auth/login", loginLimiter, csrfGuard, async (req, res, next) => {
  try {
    const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body.password === "string" ? req.body.password : "";
    if (!email || !password || email.length > 254 || password.length > 256) {
      return res.status(400).json({ error: "Enter your email and password." });
    }
    const { rows } = await pool.query(
      "SELECT id, name, email, phone, role, status, password_hash FROM administrators WHERE email = $1",
      [email],
    );
    const admin = rows[0];
    if (!admin || admin.status !== "active" || !(await bcrypt.compare(password, admin.password_hash))) {
      return res.status(401).json({ error: "Email or password is incorrect." });
    }
    await new Promise((resolve, reject) => req.session.regenerate(error => error ? reject(error) : resolve()));
    req.session.adminId = admin.id;
    req.session.csrfToken = randomUUID();
    await pool.query("UPDATE administrators SET last_login_at = NOW() WHERE id = $1", [admin.id]);
    await writeAudit(admin, "sign_in", "administrator", admin.id);
    res.json({ administrator: profile(admin), csrfToken: req.session.csrfToken });
  } catch (error) {
    next(error);
  }
});

app.get("/api/auth/me", requireAdmin, (req, res) => {
  res.json({ administrator: profile(req.admin), csrfToken: req.session.csrfToken });
});

app.post("/api/auth/logout", csrfGuard, requireAdmin, async (req, res, next) => {
  try {
    await writeAudit(req.admin, "sign_out", "administrator", req.admin.id);
    req.session.destroy(error => {
      if (error) return next(error);
      res.clearCookie("cop_session", { httpOnly: true, secure: production, sameSite: "lax" });
      res.status(204).end();
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/content", async (_req, res, next) => {
  try {
    const [pages, departments, events, sermons, departmentMedia, contacts, socials, giving, settings] = await Promise.all([
      pool.query("SELECT id, slug, title, eyebrow, content, image_url, updated_at FROM pages ORDER BY slug ASC"),
      pool.query("SELECT id, name, description, image_url, leader_name, leader_title, contact_email, contact_phone, activities, sort_order, is_active FROM departments WHERE is_active = TRUE ORDER BY sort_order ASC, name ASC"),
      pool.query("SELECT id, department_id, title, description, event_date, start_time, venue, image_url, registration_url FROM events WHERE status = 'published' ORDER BY event_date ASC"),
      pool.query("SELECT id, title, description, speaker, category, video_url, thumbnail_url, published_at FROM sermons WHERE status = 'published' ORDER BY published_at DESC"),
      pool.query("SELECT department_media.id, department_media.department_id, department_media.title, department_media.description, department_media.media_type, department_media.media_url, department_media.thumbnail_url, department_media.sort_order, departments.name AS department_name FROM department_media LEFT JOIN departments ON departments.id = department_media.department_id WHERE department_media.status = 'published' ORDER BY department_media.sort_order ASC, department_media.created_at DESC"),
      pool.query("SELECT label, value FROM contact_details ORDER BY label ASC"),
      pool.query("SELECT platform, url FROM social_links ORDER BY platform ASC"),
      pool.query("SELECT id, method, instructions, details, sort_order FROM giving_details ORDER BY sort_order ASC"),
      pool.query("SELECT heading_font, body_font FROM site_settings WHERE id = 1"),
    ]);
    const today = new Date().toISOString().slice(0, 10);
    res.json({
      pages: pages.rows,
      departments: departments.rows,
      events: events.rows,
      previousEvents: events.rows.filter(event => String(event.event_date).slice(0, 10) < today),
      sermons: sermons.rows,
      departmentMedia: departmentMedia.rows,
      contacts: contacts.rows,
      socials: socials.rows,
      giving: giving.rows,
      settings: settings.rows[0],
    });
  } catch (error) {
    next(error);
  }
});

function decodeXmlEntities(value) {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, code) => {
    if (code[0] === "#") {
      const number = code[1].toLowerCase() === "x"
        ? Number.parseInt(code.slice(2), 16)
        : Number.parseInt(code.slice(1), 10);
      return Number.isFinite(number) ? String.fromCodePoint(number) : entity;
    }
    return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[code.toLowerCase()] || entity;
  });
}

function youtubeXmlValue(source, tag) {
  const match = source.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return match
    ? decodeXmlEntities(match[1].replace(/^<!\[CDATA\[|\]\]>$/g, "").trim())
    : "";
}

function getConfiguredFacebookPageUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !["facebook.com", "www.facebook.com", "m.facebook.com"].includes(url.hostname)) return "";
    if (/^\/(?:search|watch|reel|video\.php|groups)(?:\/|$)/i.test(url.pathname)) return "";
    return url.href;
  } catch {
    return "";
  }
}

async function fetchYoutubeVideos(channelUrl) {
  let url;
  try {
    url = new URL(channelUrl);
  } catch {
    throw new Error("Add the official YouTube channel URL in Social links.");
  }
  if (url.protocol !== "https:" || !["youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname)) {
    throw new Error("The YouTube social link must point to a secure youtube.com channel URL.");
  }
  const directChannel = url.pathname.match(/^\/channel\/(UC[\w-]{22})(?:\/|$)/);
  let channelId = directChannel?.[1];
  if (!channelId) {
    const channelPageUrl = new URL(`${url.pathname.replace(/\/+$/, "")}/videos`, "https://www.youtube.com");
    const channelResponse = await fetch(channelPageUrl, {
      headers: { Accept: "text/html" },
      signal: AbortSignal.timeout(10000),
    });
    if (!channelResponse.ok) throw new Error(`YouTube channel lookup returned ${channelResponse.status}.`);
    const channelHtml = await channelResponse.text();
    channelId = channelHtml.match(/"externalId"\s*:\s*"(UC[\w-]{22})"/)?.[1]
      || channelHtml.match(/"channelId"\s*:\s*"(UC[\w-]{22})"/)?.[1]
      || channelHtml.match(/"browseId"\s*:\s*"(UC[\w-]{22})"/)?.[1];
  }
  if (!channelId) throw new Error("The YouTube channel ID could not be resolved from the social link.");

  const feedUrl = new URL("https://www.youtube.com/feeds/videos.xml");
  feedUrl.searchParams.set("channel_id", channelId);
  const feedResponse = await fetch(feedUrl, {
    headers: { Accept: "application/atom+xml, application/xml" },
    signal: AbortSignal.timeout(10000),
  });
  if (!feedResponse.ok) throw new Error(`YouTube video feed returned ${feedResponse.status}.`);
  const feed = await feedResponse.text();
  const videos = [...feed.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)]
    .slice(0, 12)
    .map(([, entry]) => {
      const id = youtubeXmlValue(entry, "yt:videoId");
      if (!/^[\w-]{11}$/.test(id)) return null;
      return {
        id,
        title: youtubeXmlValue(entry, "title") || "Church video",
        publishedAt: youtubeXmlValue(entry, "published"),
        thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      };
    })
    .filter(Boolean);
  let liveVideoId = "";
  try {
    const liveResponse = await fetch(
      `https://www.youtube.com/embed/live_stream?channel=${encodeURIComponent(channelId)}&rel=0`,
      { headers: { Accept: "text/html" }, signal: AbortSignal.timeout(10000) },
    );
    if (liveResponse.ok) {
      const liveHtml = await liveResponse.text();
      liveVideoId = liveResponse.url.match(/\/embed\/([\w-]{11})(?:[/?]|$)/)?.[1]
        || liveHtml.match(/"videoId"\s*:\s*"([\w-]{11})"/)?.[1]
        || liveHtml.match(/youtube\.com\/embed\/([\w-]{11})/)?.[1]
        || "";
      if (liveVideoId) {
        const isLive = /"isLiveBroadcast"\s*:\s*true/i.test(liveHtml)
          || /"isLiveNow"\s*:\s*true/i.test(liveHtml)
          || /"isLiveContent"\s*:\s*true/i.test(liveHtml)
          || /"liveBroadcastDetails"\s*:/.test(liveHtml);
        if (!isLive) liveVideoId = "";
      }
    }
  } catch {
    liveVideoId = "";
  }

  return {
    channelId,
    isLive: Boolean(liveVideoId),
    liveVideoId,
    liveStreamUrl: liveVideoId
      ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(liveVideoId)}?rel=0`
      : "",
    videos,
  };
}

async function fetchFacebookVideos(pageUrl) {
  const facebookPageUrl = getConfiguredFacebookPageUrl(pageUrl);
  if (!facebookPageUrl) {
    return { message: "Add the official Facebook Page URL in Social links to enable its video feed." };
  }
  const pageId = process.env.FACEBOOK_PAGE_ID;
  const accessToken = process.env.FACEBOOK_PAGE_ACCESS_TOKEN;
  if (!pageId || !/^\d+$/.test(pageId) || !accessToken) {
    return {
      pageUrl: facebookPageUrl,
      message: "The Facebook Page is linked. Add FACEBOOK_PAGE_ID and FACEBOOK_PAGE_ACCESS_TOKEN to the server environment to load its videos.",
    };
  }
  const endpoint = new URL(`https://graph.facebook.com/v27.0/${pageId}/feed`);
  endpoint.searchParams.set("fields", "id,message,created_time,permalink_url,attachments{type}");
  endpoint.searchParams.set("limit", "25");
  const response = await fetch(endpoint, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(10000),
  });
  const body = await response.json();
  if (!response.ok || body.error || !Array.isArray(body.data)) {
    throw new Error("Facebook videos could not be loaded. Check the Page ID, access token, and Page permissions.");
  }
  const videos = body.data.flatMap(post => {
    const attachments = post.attachments?.data || [];
    if (!attachments.some(attachment => typeof attachment.type === "string" && attachment.type.toLowerCase().includes("video"))) return [];
    if (typeof post.permalink_url !== "string") return [];
    try {
      const url = new URL(post.permalink_url);
      if (url.protocol !== "https:" || !["facebook.com", "www.facebook.com", "m.facebook.com"].includes(url.hostname)) return [];
      return [{
        title: typeof post.message === "string" ? post.message.slice(0, 120) : "",
        description: typeof post.message === "string" ? post.message.slice(0, 280) : "",
        publishedAt: typeof post.created_time === "string" ? post.created_time : "",
        url: url.href,
      }];
    } catch {
      return [];
    }
  }).slice(0, 6);
  return { pageUrl: facebookPageUrl, videos };
}

let socialVideosCache = { value: null, expiresAt: 0, pending: null };

async function loadSocialVideoData() {
  const { rows } = await pool.query(
    "SELECT platform, url FROM social_links WHERE LOWER(platform) IN ('youtube', 'facebook')",
  );
  const linkFor = platform => rows.find(item => item.platform.toLowerCase() === platform)?.url || "";
  const [youtubeResult, facebookResult] = await Promise.allSettled([
    fetchYoutubeVideos(linkFor("youtube")),
    fetchFacebookVideos(linkFor("facebook")),
  ]);
  return {
    youtube: youtubeResult.status === "fulfilled"
      ? youtubeResult.value
      : { error: youtubeResult.reason instanceof Error ? youtubeResult.reason.message : "YouTube videos could not be loaded. Please try again." },
    facebook: facebookResult.status === "fulfilled"
      ? facebookResult.value
      : { error: facebookResult.reason instanceof Error ? facebookResult.reason.message : "Facebook videos could not be loaded. Please try again." },
  };
}

app.get("/api/social-videos", async (_req, res, next) => {
  if (socialVideosCache.value && socialVideosCache.expiresAt > Date.now()) {
    return res.json(socialVideosCache.value);
  }
  if (!socialVideosCache.pending) socialVideosCache.pending = loadSocialVideoData();
  const pendingRequest = socialVideosCache.pending;
  try {
    const data = await pendingRequest;
    socialVideosCache = { value: data, expiresAt: Date.now() + 60 * 1000, pending: null };
    res.json(data);
  } catch (error) {
    socialVideosCache.pending = null;
    next(error);
  }
});

app.post("/api/contact", sameOriginGuard, contactLimiter, async (req, res, next) => {
  try {
    const fields = ["name", "email", "subject", "message"];
    if (fields.some(field => typeof req.body[field] !== "string" || !req.body[field].trim())) {
      return res.status(400).json({ error: "Please complete every field." });
    }
    const message = Object.fromEntries(fields.map(field => [field, req.body[field].trim()]));
    if (!validEmail(message.email)) return res.status(400).json({ error: "Enter a valid email address." });
    if (fields.some(field => message[field].length > (field === "message" ? 5000 : 180))) {
      return res.status(400).json({ error: "One or more fields are too long." });
    }
    await pool.query(
      "INSERT INTO contact_messages (name, email, subject, message) VALUES ($1, $2, $3, $4)",
      [message.name, message.email, message.subject, message.message],
    );
    res.status(201).json({ message: "Thank you. Your message has been received." });
  } catch (error) {
    next(error);
  }
});

app.get("/api/admin/profile", requireAdmin, (req, res) => res.json({ administrator: profile(req.admin) }));

app.get("/api/admin/audit-logs", requireAdmin, async (req, res, next) => {
  try {
    const limit = Math.max(1, Math.min(Number(req.query.limit) || 100, 250));
    const { rows } = await pool.query(
      "SELECT id, administrator_email, action, target_type, target_id, created_at FROM audit_logs ORDER BY created_at DESC LIMIT $1",
      [limit],
    );
    res.json(rows);
  } catch (error) {
    next(error);
  }
});

app.get("/api/admin/administrators", requireAdmin, requireRole("super_admin"), async (_req, res, next) => {
  try {
    const { rows } = await pool.query(
      "SELECT id, name, email, phone, role, status, created_at, updated_at, last_login_at FROM administrators ORDER BY created_at ASC",
    );
    res.json(rows);
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/administrators", requireAdmin, csrfGuard, requireRole("super_admin"), async (req, res, next) => {
  let client;
  try {
    client = await pool.connect();
    const { name, email, phone = "", role, password } = req.body;
    if (typeof name !== "string" || !name.trim() || name.trim().length > 120 ||
        typeof email !== "string" || email.trim().length > 254 || !validEmail(email.trim()) ||
        typeof phone !== "string" || phone.length > 50 ||
        !["super_admin", "admin", "editor"].includes(role) ||
        typeof password !== "string" || password.length < 12 || password.length > 128) {
      return res.status(400).json({ error: "Provide a name, valid email, phone, supported role, and a password of at least 12 characters." });
    }
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(834701)");
    const { rows: countRows } = await client.query("SELECT COUNT(*)::int AS count FROM administrators WHERE status = 'active'");
    if (countRows[0].count >= 5) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "The maximum of five active administrators has been reached." });
    }
    const hash = await bcrypt.hash(password, 12);
    const { rows } = await client.query(
      "INSERT INTO administrators (name, email, phone, role, password_hash) VALUES ($1, $2, $3, $4, $5) RETURNING id, name, email, phone, role, status, created_at",
      [name.trim(), email.trim().toLowerCase(), phone.trim(), role, hash],
    );
    await client.query("COMMIT");
    await writeAudit(req.admin, "create", "administrator", rows[0].id);
    res.status(201).json(rows[0]);
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    if (error.code === "23505") return res.status(409).json({ error: "An administrator with that email already exists." });
    next(error);
  } finally {
    if (client) client.release();
  }
});

app.patch("/api/admin/administrators/:id", requireAdmin, csrfGuard, requireRole("super_admin"), async (req, res, next) => {
  let client;
  try {
    client = await pool.connect();
    const editable = ["name", "email", "phone", "role", "status"];
    const values = {};
    for (const field of editable) {
      if (req.body[field] === undefined) continue;
      if (typeof req.body[field] !== "string") return res.status(400).json({ error: `${field} must be a string.` });
      values[field] = req.body[field].trim();
    }
    if (req.body.password !== undefined) {
      if (typeof req.body.password !== "string" || req.body.password.length < 12 || req.body.password.length > 128) {
        return res.status(400).json({ error: "Password must contain at least 12 characters." });
      }
      values.password_hash = await bcrypt.hash(req.body.password, 12);
    }
    if (values.name !== undefined && (!values.name || values.name.length > 120)) return res.status(400).json({ error: "Enter a name of 1–120 characters." });
    if (values.email !== undefined && (!validEmail(values.email) || values.email.length > 254)) return res.status(400).json({ error: "Enter a valid email address." });
    if (values.phone !== undefined && values.phone.length > 50) return res.status(400).json({ error: "Phone number is too long." });
    if (values.role !== undefined && !["super_admin", "admin", "editor"].includes(values.role)) return res.status(400).json({ error: "Select a supported role." });
    if (values.status !== undefined && !["active", "inactive"].includes(values.status)) return res.status(400).json({ error: "Status must be active or inactive." });
    if (req.params.id === req.admin.id && (values.status === "inactive" || (values.role !== undefined && values.role !== "super_admin"))) {
      return res.status(400).json({ error: "Use another active super administrator to change or deactivate your own account." });
    }
    if (Object.keys(values).length === 0) return res.status(400).json({ error: "No editable fields were provided." });
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(834701)");
    const { rows: currentRows } = await client.query("SELECT * FROM administrators WHERE id = $1 FOR UPDATE", [req.params.id]);
    const current = currentRows[0];
    if (!current) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Administrator not found." });
    }
    const nextStatus = values.status || current.status;
    const nextRole = values.role || current.role;
    if (current.status === "active" && (nextStatus !== "active" || nextRole !== "super_admin") && current.role === "super_admin" && current.status === "active") {
      const { rows: admins } = await client.query("SELECT COUNT(*)::int AS count FROM administrators WHERE status = 'active' AND role = 'super_admin'");
      if (admins[0].count <= 1) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "At least one active super administrator must remain." });
      }
    }
    if (current.status !== "active" && nextStatus === "active") {
      const { rows: countRows } = await client.query("SELECT COUNT(*)::int AS count FROM administrators WHERE status = 'active'");
      if (countRows[0].count >= 5) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "The maximum of five active administrators has been reached." });
      }
    }
    const fields = Object.keys(values);
    const assignments = fields.map((field, index) => `${field} = $${index + 1}`);
    const params = fields.map(field => values[field]);
    assignments.push("updated_at = NOW()");
    params.push(req.params.id);
    const { rows } = await client.query(
      `UPDATE administrators SET ${assignments.join(", ")} WHERE id = $${params.length} RETURNING id, name, email, phone, role, status, created_at, updated_at, last_login_at`,
      params,
    );
    await client.query("COMMIT");
    await writeAudit(req.admin, "update", "administrator", req.params.id);
    res.json(rows[0]);
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    if (error.code === "23505") return res.status(409).json({ error: "An administrator with that email already exists." });
    next(error);
  } finally {
    if (client) client.release();
  }
});

app.delete("/api/admin/administrators/:id", requireAdmin, csrfGuard, requireRole("super_admin"), async (req, res, next) => {
  let client;
  try {
    client = await pool.connect();
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(834701)");
    const { rows } = await client.query("SELECT id, role, status FROM administrators WHERE id = $1 FOR UPDATE", [req.params.id]);
    if (!rows[0]) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Administrator not found." });
    }
    if (rows[0].id === req.admin.id) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "You cannot remove your own account." });
    }
    if (rows[0].status === "active" && rows[0].role === "super_admin") {
      const { rows: admins } = await client.query("SELECT COUNT(*)::int AS count FROM administrators WHERE status = 'active' AND role = 'super_admin'");
      if (admins[0].count <= 1) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "At least one active super administrator must remain." });
      }
    }
    await client.query("DELETE FROM administrators WHERE id = $1", [req.params.id]);
    await client.query("COMMIT");
    await writeAudit(req.admin, "delete", "administrator", req.params.id);
    res.status(204).end();
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    next(error);
  } finally {
    if (client) client.release();
  }
});

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.mimetype)) {
      return callback(new Error("Upload a JPG, PNG, WebP, or GIF image."));
    }
    callback(null, true);
  },
});

app.post("/api/admin/media/upload", requireAdmin, csrfGuard, imageUpload.single("image"), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: "Choose an image to upload." });
    const title = typeof req.body.title === "string" ? req.body.title.trim() : "";
    const description = typeof req.body.description === "string" ? req.body.description.trim() : "";
    if (!title || title.length > 180 || description.length > 12000) return res.status(400).json({ error: "Add a title and keep the description under 12,000 characters." });
    const image = await sharp(req.file.buffer, { failOn: "error", limitInputPixels: 40000000 })
      .rotate()
      .resize({ width: 2200, height: 2200, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
    const filename = `${randomUUID()}.webp`;
    const { rows } = await pool.query(
      "INSERT INTO media_assets (title, description, filename, mime_type, size_bytes, image_data, uploaded_by) VALUES ($1, $2, $3, 'image/webp', $4, $5, $6) RETURNING id, title, description, filename, mime_type, size_bytes, created_at",
      [title, description, filename, image.length, image, req.admin.id],
    );
    await writeAudit(req.admin, "upload", "media_asset", rows[0].id);
    res.status(201).json({ ...rows[0], image_url: `/api/media/${filename}` });
  } catch (error) {
    if (error.message && /Input buffer|unsupported image|corrupt/i.test(error.message)) {
      return res.status(400).json({ error: "That image could not be decoded. Please choose a valid JPG, PNG, WebP, or GIF file." });
    }
    next(error);
  }
});

app.get("/api/media/:filename", async (req, res, next) => {
  try {
    if (!/^[0-9a-f-]{36}\.webp$/.test(req.params.filename)) return res.status(404).end();
    const { rows } = await pool.query("SELECT image_data, size_bytes FROM media_assets WHERE filename = $1", [req.params.filename]);
    if (!rows[0]) return res.status(404).end();
    res.set({ "Content-Type": "image/webp", "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" });
    res.send(rows[0].image_data);
  } catch (error) {
    next(error);
  }
});

app.get("/api/admin/appearance", requireAdmin, async (_req, res, next) => {
  try {
    const { rows } = await pool.query("SELECT heading_font, body_font FROM site_settings WHERE id = 1");
    res.json(rows[0]);
  } catch (error) {
    next(error);
  }
});

app.put("/api/admin/appearance", requireAdmin, csrfGuard, async (req, res, next) => {
  try {
    const { heading_font: headingFont, body_font: bodyFont } = req.body || {};
    if (!availableFonts.includes(headingFont) || !availableFonts.includes(bodyFont)) {
      return res.status(400).json({ error: "Choose heading and body fonts from the available list." });
    }
    const { rows } = await pool.query(
      `INSERT INTO site_settings (id, heading_font, body_font)
       VALUES (1, $1, $2)
       ON CONFLICT (id) DO UPDATE
       SET heading_font = EXCLUDED.heading_font, body_font = EXCLUDED.body_font, updated_at = NOW()
       RETURNING heading_font, body_font`,
      [headingFont, bodyFont],
    );
    await writeAudit(req.admin, "update", "site_settings", "typography");
    res.json(rows[0]);
  } catch (error) {
    next(error);
  }
});

app.get("/api/admin/:collection", requireAdmin, async (req, res, next) => {
  try {
    const { collection } = req.params;
    const spec = contentTables[collection];
    if (!spec) return res.status(404).json({ error: "Unknown content collection." });
    if (collection === "contact_messages" && req.admin.role === "editor") {
      return res.status(403).json({ error: "You do not have permission to view contact messages." });
    }
    const { rows } = collection === "events"
      ? await pool.query(
        `SELECT events.${spec.columns.join(", events.")}, departments.name AS department_name
         FROM events LEFT JOIN departments ON departments.id = events.department_id
         ORDER BY ${spec.order}`,
      )
      : collection === "department_media"
        ? await pool.query(
          `SELECT department_media.${spec.columns.join(", department_media.")}, departments.name AS department_name
           FROM department_media LEFT JOIN departments ON departments.id = department_media.department_id
           ORDER BY ${spec.order}`,
        )
        : await pool.query(`SELECT ${spec.columns.join(", ")} FROM ${collection} ORDER BY ${spec.order}`);
    res.json(collection === "media_assets" ? rows.map(row => ({ ...row, image_url: `/api/media/${row.filename}` })) : rows);
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/:collection", requireAdmin, csrfGuard, async (req, res, next) => {
  try {
    const { collection } = req.params;
    const spec = contentTables[collection];
    if (!spec || collection === "media_assets" || collection === "contact_messages") return res.status(404).json({ error: "Unknown content collection." });
    const result = sanitizeFields(req.body, spec.editable, spec.required);
    if (result.error) return res.status(400).json({ error: result.error });
    const missingField = spec.required.find(field => !result.values[field]);
    if (missingField) return res.status(400).json({ error: `${missingField} is required.` });
    const fields = Object.keys(result.values);
    const params = fields.map(field => result.values[field]);
    const placeholders = fields.map((_field, index) => `$${index + 1}`);
    const { rows } = await pool.query(
      `INSERT INTO ${collection} (${fields.join(", ")}) VALUES (${placeholders.join(", ")}) RETURNING ${spec.columns.join(", ")}`,
      params,
    );
    if (collection === "social_links") socialVideosCache = { value: null, expiresAt: 0, pending: null };
    await writeAudit(req.admin, "create", collection, rows[0].id);
    res.status(201).json(rows[0]);
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "That value already exists." });
    if (error.code === "23503" && ["events", "department_media"].includes(req.params.collection)) return res.status(400).json({ error: "Choose an existing department or leave the department blank." });
    next(error);
  }
});

app.put("/api/admin/:collection/:id", requireAdmin, csrfGuard, async (req, res, next) => {
  try {
    const { collection } = req.params;
    const spec = contentTables[collection];
    if (!spec || collection === "contact_messages") return res.status(404).json({ error: "Unknown content collection." });
    const result = sanitizeFields(req.body, spec.editable, spec.required);
    if (result.error) return res.status(400).json({ error: result.error });
    const fields = Object.keys(result.values);
    const params = fields.map(field => result.values[field]);
    const assignments = fields.map((field, index) => `${field} = $${index + 1}`);
    if (spec.columns.includes("updated_at")) assignments.push("updated_at = NOW()");
    params.push(req.params.id);
    const { rows } = await pool.query(
      `UPDATE ${collection} SET ${assignments.join(", ")} WHERE id = $${params.length} RETURNING ${spec.columns.join(", ")}`,
      params,
    );
    if (!rows[0]) return res.status(404).json({ error: "Content item not found." });
    if (collection === "social_links") socialVideosCache = { value: null, expiresAt: 0, pending: null };
    await writeAudit(req.admin, "update", collection, req.params.id);
    res.json(collection === "media_assets" ? { ...rows[0], image_url: `/api/media/${rows[0].filename}` } : rows[0]);
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "That value already exists." });
    if (error.code === "23503" && ["events", "department_media"].includes(req.params.collection)) return res.status(400).json({ error: "Choose an existing department or leave the department blank." });
    next(error);
  }
});

app.delete("/api/admin/:collection/:id", requireAdmin, csrfGuard, async (req, res, next) => {
  try {
    const { collection } = req.params;
    const spec = contentTables[collection];
    if (!spec) return res.status(404).json({ error: "Unknown content collection." });
    if (collection === "contact_messages" && req.admin.role === "editor") {
      return res.status(403).json({ error: "You do not have permission to delete contact messages." });
    }
    const { rows } = await pool.query(`DELETE FROM ${collection} WHERE id = $1 RETURNING id`, [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: "Content item not found." });
    if (collection === "social_links") socialVideosCache = { value: null, expiresAt: 0, pending: null };
    await writeAudit(req.admin, "delete", collection, req.params.id);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.get(["/about", "/departments", "/events", "/contact", "/giving"], (req, res) => {
  res.sendFile(path.join(__dirname, "public", `${req.path.slice(1)}.html`));
});
app.get("/admin", (_req, res) => res.sendFile(path.join(__dirname, "public", "admin", "index.html")));
app.get("*", (req, res) => {
  if (req.path.startsWith("/api/")) return res.status(404).json({ error: "API endpoint not found." });
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.use((error, _req, res, _next) => {
  if (error instanceof SyntaxError && error.status === 400 && "body" in error) {
    return res.status(400).json({ error: "Request body must be valid JSON." });
  }
  if (error instanceof multer.MulterError) {
    const message = error.code === "LIMIT_FILE_SIZE" ? "Images must be 5 MB or smaller." : "The image upload could not be completed.";
    return res.status(400).json({ error: message });
  }
  if (error.message && /Upload a JPG/.test(error.message)) return res.status(400).json({ error: error.message });
  if (error.code === "23503") return res.status(400).json({ error: "This item is still in use and cannot be removed." });
  console.error("Request failed:", error);
  res.status(500).json({ error: "Something went wrong. Please try again." });
});

async function initialize() {
  const schema = await fs.readFile(path.join(__dirname, "schema.sql"), "utf8");
  await pool.query(schema);
  await pool.query(
    `WITH migration AS (
       INSERT INTO app_migrations (name) VALUES ('department-accordion-v1')
       ON CONFLICT DO NOTHING
       RETURNING name
     )
     UPDATE departments SET is_active = FALSE
     WHERE name IN ('Sunday School Department', 'Youth Ministry — Teens', 'Youth Ministry — Young Professionals', 'Couples Ministry')
       AND EXISTS (SELECT 1 FROM migration)`,
  );
  await pool.query(
    `INSERT INTO pages (slug, title, eyebrow, content, image_url) VALUES
      ('about', 'A place to belong. A family growing in faith.', 'WHO WE ARE', 'Cathedral of Praise is a welcoming church family committed to worship, the Word, and serving our community. Come as you are and grow with us.', ''),
      ('welcome', 'There is a place for you here.', 'WELCOME HOME', 'Join us as we worship, grow in faith, and make a difference together.', ''),
      ('hero-1', 'Find your place.|Find your people.', 'A COMMUNITY OF FAITH & HOPE', 'Whether you’re exploring faith or searching for a church to call home, there’s a seat at the table for you.', '/images/cathedral-sanctuary.webp'),
      ('hero-2', 'Find your place.|Find your people.', 'A COMMUNITY OF FAITH & HOPE', 'Whether you’re exploring faith or searching for a church to call home, there’s a seat at the table for you.', 'https://images.unsplash.com/photo-1507692049790-de58290a4334?auto=format&fit=crop&w=2200&q=85'),
      ('hero-3', 'Find your place.|Find your people.', 'A COMMUNITY OF FAITH & HOPE', 'Whether you’re exploring faith or searching for a church to call home, there’s a seat at the table for you.', 'https://images.unsplash.com/photo-1517486808906-6ca8b3f04846?auto=format&fit=crop&w=2200&q=85'),
      ('departments-intro', 'A community for |every season.', 'LIFE IS BETTER TOGETHER', 'Find a ministry, activity, and community where you can belong.', ''),
      ('events-intro', 'Good things are |gathering.', 'MARK YOUR CALENDAR', 'Life is better in good company.', ''),
      ('sermons-intro', 'A little faith|goes a long way.', 'WORDS FOR THE JOURNEY', 'Honest teaching, a little encouragement, and thoughtful reminders for whatever life is asking of you today.', ''),
      ('visit', 'Your Sunday|starts right here.', 'THERE’S A SEAT WITH YOUR NAME ON IT', 'We’d love to meet you, help you find your way around, and make your first visit feel like the start of something special.', ''),
      ('giving', 'Goodness grows|when we give.', 'LIVE GENEROUSLY', 'Giving is a personal expression of gratitude. Thank you for the generosity that helps care for people and strengthen our community. There is no online payment connection configured at this time.', ''),
      ('contact', 'Come on in.', 'WE’RE EASY TO FIND', 'Questions, prayer, or just a hello? We’d love to hear from you.', '')
     ON CONFLICT (slug) DO NOTHING`,
  );
  await pool.query(
    `UPDATE pages SET image_url = '/images/cathedral-sanctuary.webp'
     WHERE slug = 'hero-1'
      AND image_url = 'https://images.unsplash.com/photo-1438032005730-c779502df39b?auto=format&fit=crop&w=2200&q=85'`,
  );
  await pool.query(
    `INSERT INTO departments (name, description, leader_name, leader_title, activities, sort_order) VALUES
      ('Pastoral Department', 'Caring leadership and spiritual guidance for every season of life.', 'Church leadership', 'Pastoral team', 'Prayer, pastoral care, and discipleship', 1),
      ('Praise and Worship Department', 'A team of musicians and singers helping our church worship together.', 'Worship team', 'Department leaders', 'Sunday worship and rehearsals', 2),
      ('Youth Department', 'Faith, friendship, and purpose for young people in every season of life.', 'Youth ministry team', 'Youth leaders', 'Youth fellowship, Bible study, mentoring, and service', 3),
      ('Ushering Department', 'A warm welcome and thoughtful care for everyone who walks through our doors.', 'Ushering team', 'Department leaders', 'Sunday services and special gatherings', 4),
      ('Couples Department', 'Encouragement and connection for couples building Christ-centred relationships.', 'Couples ministry team', 'Department leaders', 'Couples fellowship and relationship workshops', 5)
     ON CONFLICT DO NOTHING`,
  );
  await pool.query(
    `INSERT INTO contact_details (label, value) VALUES
      ('Address', 'Church address to be confirmed'),
      ('Phone', 'Church phone to be confirmed'),
      ('Email', 'Church email to be confirmed'),
      ('GPS coordinates', '-1.3244061, 36.883875'),
      ('Sunday service', '9:00 AM to 1:00 PM'),
      ('Midweek gathering', 'Every Wednesday, 5:30 PM to 8:00 PM')
     ON CONFLICT (label) DO NOTHING`,
  );
  await pool.query(
    `UPDATE contact_details
     SET value = CASE label
       WHEN 'Address' THEN $1
       WHEN 'Phone' THEN $2
       WHEN 'Email' THEN $3
       WHEN 'GPS coordinates' THEN $4
     END
     WHERE (label = 'Address' AND value IN ('Church address to be confirmed', ''))
        OR (label = 'Phone' AND value IN ('Church phone to be confirmed', ''))
        OR (label = 'Email' AND value IN ('Church email to be confirmed', ''))
        OR (label = 'GPS coordinates' AND value = '')`,
    [
      'Cathedral of Praise Imara Daima, along Mastermind Junction, close to Imara Mall in Embakasi South, Nairobi, Kenya',
      '0729143582',
      'copmiministries@gmail.com',
      '-1.3244061, 36.883875',
    ],
  );
  await pool.query(
    `UPDATE contact_details
     SET value = $1
     WHERE label = 'Sunday service' AND value IN ('Sunday service time to be confirmed', '')`,
    ['9:00 AM to 1:00 PM'],
  );
  await pool.query(
    `UPDATE contact_details
     SET value = $1
     WHERE label = 'Midweek gathering' AND value IN ('Midweek gathering time to be confirmed', '')`,
    ['Every Wednesday, 5:30 PM to 8:00 PM'],
  );
  await pool.query(
    `INSERT INTO social_links (platform, url) VALUES
      ('WhatsApp', 'https://wa.me/254729143582'), ('Facebook', 'https://www.facebook.com/search/top/?q=cathedral%20of%20praise%20ministry%20intl%27%20-%20imara%20daima%20with...'), ('YouTube', 'https://www.youtube.com/@cathedralofpraiseministries'), ('TikTok', 'https://www.tiktok.com/@cathedral_of_praise?lang=en')
     ON CONFLICT (platform) DO NOTHING`,
  );
  await pool.query(
    `INSERT INTO giving_details (method, instructions, details, sort_order) VALUES
      ('Tithes', 'Give in faith and gratitude. Please confirm official giving instructions with the church office.', 'Official bank or mobile-money details have not yet been provided.', 1),
      ('Offerings', 'Offerings may be given during a church gathering. Contact the church office for current arrangements.', 'No payment details have been configured.', 2),
      ('Donations', 'For designated gifts and donations, please speak with the church office.', 'Online giving is not connected.', 3)
     ON CONFLICT DO NOTHING`,
  );
  await pool.query(
    `WITH migration AS (
       INSERT INTO app_migrations (name) VALUES ('mpesa-giving-dashboard-v1')
       ON CONFLICT DO NOTHING
       RETURNING name
     )
     DELETE FROM giving_details
     WHERE method <> 'M-Pesa' AND EXISTS (SELECT 1 FROM migration)`,
  );
  await pool.query(
    `INSERT INTO giving_details (method, instructions, details, sort_order)
     VALUES ('M-Pesa', 'M-Pesa number: 07 29 143 582', 'Paybill: 997951; Account number: 0951004545', 1)
     ON CONFLICT (method) DO NOTHING`,
  );
}

initialize().then(() => {
  app.listen(port, () => console.log(`Cathedral of Praise is listening on port ${port}.`));
}).catch(error => {
  console.error("Application startup failed:", error);
  process.exitCode = 1;
});
