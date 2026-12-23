# Cathedral of Praise

A responsive church website with a PostgreSQL-backed public site, a private administrator dashboard, image uploads, content management, and Render deployment configuration.

## What is included

- Public home page with a configurable sanctuary-image slideshow, welcome and About content, five expandable departments with department-specific upcoming events, searchable events and sermons, an M-Pesa giving dashboard, and a WhatsApp contact form. The visit section displays editable service times and dynamic call/email links. The events page includes a live upcoming-event dashboard, a YouTube livestream player, and the latest YouTube and configured Facebook videos. About, departments, events, contact, and giving are also available as independent pages at `/about`, `/departments`, `/events`, `/contact`, and `/giving`.
- `/admin` sign-in and role-based dashboard for pages, departments, events, sermons, giving instructions, contact details, social links, image uploads, typography settings, visitor messages, account management, and the audit log.
- REST API, PostgreSQL schema, validated inputs, hashed passwords, rate-limited sign-in and contact forms, CSRF protection for signed-in mutations, secure session cookies, and automatic WebP image optimization.
- Render blueprint for the web service and PostgreSQL database.

The supplied church address, phone number, email, map-listed GPS pin, Sunday service time (**9:00 AM to 1:00 PM**), and M-Pesa giving details are configured in the app. GPS coordinates use `latitude, longitude` format. The map and directions follow the saved coordinates, or use the saved address when no valid coordinates are set. The public giving dashboard displays M-Pesa number **07 29 143 582**, Paybill **997951**, and account number **0951004545**. **The website does not process payments, and no real administrator account is included.**

The weekly midweek gathering is every Wednesday from **5:30 PM to 8:00 PM**. The contact form prepares a WhatsApp message addressed to **07 29 143 582**; visitors must review and tap Send in WhatsApp. Replies arrive in WhatsApp, and these messages are not delivered to the website admin inbox. Phone and email links use the values saved under **Contact details**.

## Requirements

- Node.js 20 or newer
- PostgreSQL 14 or newer
- npm (on Windows, `npm.cmd` works in PowerShell systems where running `npm.ps1` is disabled)

## Local setup

1. Create a PostgreSQL database, for example `cathedral_of_praise`.
2. Copy `.env.example` to `.env` and set `DATABASE_URL` to that database. Replace `SESSION_SECRET` with at least 32 random characters. For example, generate one with `node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"`.
3. Install dependencies:

   ```powershell
   npm.cmd install
   ```

4. Create the first super administrator. PowerShell example:

   ```powershell
   $env:ADMIN_NAME = "Church Administrator"
   $env:ADMIN_EMAIL = "your-official-admin-email@example.org"
   $env:ADMIN_PASSWORD = "enter-a-unique-password-of-at-least-12-characters"
   npm.cmd run admin:create
   Remove-Item Env:ADMIN_NAME, Env:ADMIN_EMAIL, Env:ADMIN_PASSWORD
   ```

   The command hashes the password with bcrypt and does not print or store it in the source code. Use a private, trusted terminal; do not share real credentials.

5. Start the website:

   ```powershell
   npm.cmd start
   ```

6. Visit `http://localhost:3000` and sign in at `http://localhost:3000/admin`.

The application creates/updates its database tables and inserts editable sample departments, placeholder contact and giving details, and default home-page content when it starts. Existing content is preserved on subsequent restarts.

## Preview with VS Code Live Server

Open this project folder (`COPMI.HTML`) in VS Code and open its root `index.html` with Live Server. The workspace Live Server setting serves the project root, and the root page forwards to `public/index.html`. After changing the Live Server root setting, stop and start Live Server once so it reloads the setting. Public pages, styles, images, and navigation work as a static preview.

Live Server does not run the Node.js API or PostgreSQL, so admin sign-in, saved content, event/media management, and live database content require the full local setup above. For those features, configure `.env` and PostgreSQL, run `npm.cmd start`, then use `http://localhost:3000` (admin at `/admin`).

## Administrator roles and safety

- **Super admin:** edit site content and manage administrator accounts.
- **Admin:** manage site content and view visitor messages.
- **Editor:** manage site content without access to visitor messages or administrator accounts.
- At most five administrators can be active. Account-limit changes are serialized by PostgreSQL; at least one active super admin must remain.
- Create additional accounts from **Administrators** after signing in as a super admin. Deactivated accounts cannot sign in.
- To create the initial super admin, run `npm run admin:create` from a trusted terminal. This is intentionally not an unauthenticated public API.
- Use HTTPS in production, protect your `.env` and Render dashboard, use strong unique passwords, and deactivate departed administrators promptly.

## Content and media

- In **Homepage & pages**, edit the `hero-1`, `hero-2`, and `hero-3` entries to manage the home-page slideshow. Each slide has an image URL or site-local image path, heading, small heading, and description. The bundled sanctuary image is the default for `hero-1`; use `/images/filename.webp` or an uploaded `/api/media/filename.webp` path for site-local images. Put `|` in a heading to create a line break and emphasized second line.
- Edit the `about`, `welcome`, `departments-intro`, `events-intro`, `sermons-intro`, `visit`, `giving`, and `contact` page entries to customize their public section text. An optional image URL can be used where supported.
- Add and edit departments, events, and sermons from their dashboard sections. Choose whether departments are visible publicly; assign each event to a department to show it in that department's upcoming-events accordion. Upcoming events and previous gatherings are displayed separately; the events dashboard counts upcoming events and highlights the next gathering. Sermon categories drive the public category filters. YouTube and Vimeo URLs can be played in an embedded video dialog.
- The events page reads the latest YouTube uploads from the YouTube channel configured under Social links and embeds its live stream when available. Facebook video listings read recent Page feed posts and require an official Facebook Page URL under Social links, `FACEBOOK_PAGE_ID`, and `FACEBOOK_PAGE_ACCESS_TOKEN` in the private server environment. The token must belong to a Page admin and have `pages_read_engagement` and `pages_read_user_content`; never add tokens to source files, the admin content fields, or public support messages.
- In **Appearance & fonts**, preview and save a heading font and body font for the public website and admin dashboard. Font choices are validated against a fixed list and saved in PostgreSQL; Google Fonts are loaded dynamically, with system-font fallbacks.
- Upload images in **Image library**. Supported file types: JPEG, PNG, WebP, and GIF. Maximum original size: 5 MB. Images are validated, resized, converted to WebP, and stored as bytes in PostgreSQL. Copy an image URL into an image field on a page, department, event, or sermon.
- Update the rows in **Contact details** and **Social links** to show official details. The public visit/contact sections read the saved phone, email, and service times; these also determine the WhatsApp contact destination.

## Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string. |
| `SESSION_SECRET` | Yes | At least 32 characters of private session-signing entropy. |
| `NODE_ENV` | No | Set `production` when deployed. Enables secure cookies and production security headers. |
| `PORT` | No | HTTP port; defaults to `3000`. Render provides this automatically. |
| `DATABASE_SSL` | No | Set `true` when the selected PostgreSQL provider requires TLS. |
| `APP_ORIGIN` | Recommended | Canonical public app origin (for example `https://your-service.onrender.com`). When set, cross-origin contact submissions and API mutations are rejected; permissive API CORS is not enabled. |
| `FACEBOOK_PAGE_ID` | No | Facebook Page ID used to retrieve the latest public Page videos on the events page. |
| `FACEBOOK_PAGE_ACCESS_TOKEN` | No | Private Meta Page access token for the configured Facebook Page video feed. Set only in the server's protected environment. |
| `ADMIN_NAME` | First setup only | Initial administrator name for `npm run admin:create`. Supply in the trusted environment, not in source. |
| `ADMIN_EMAIL` | First setup only | Initial administrator email for `npm run admin:create`. |
| `ADMIN_PASSWORD` | First setup only | Initial administrator password, minimum 12 characters. It is bcrypt-hashed before storage. |

Never commit `.env` or paste private deployment settings into public support channels.

## API reference

All responses use JSON unless noted. The public website uses `/api/content`; administrator write requests require a signed-in session and `X-CSRF-Token` obtained from `/api/auth/me` or `/api/auth/csrf`.

| Method and path | Access | Purpose |
| --- | --- | --- |
| `GET /health` | Public | Database-backed health check for Render. |
| `GET /api/content` | Public | Published pages, visible departments, published events with their optional department IDs, sermons, contact details, social links, giving methods, and typography settings. |
| `GET /api/social-videos` | Public | Latest YouTube channel videos and, when configured, Facebook Page videos. |
| `POST /api/contact` | Public, rate-limited | Validate and save a visitor message. |
| `GET /api/auth/csrf` | Public | Start a session and issue a CSRF token for sign-in. |
| `POST /api/auth/login` | Public, rate-limited | Authenticate an active administrator. |
| `GET /api/auth/me` | Signed in | Return administrator profile and current CSRF token. |
| `POST /api/auth/logout` | Signed in, CSRF | Sign out and invalidate the session. |
| `GET /api/admin/:collection` | Signed in | Read manageable content (`pages`, `departments`, `events`, `sermons`, `contact_details`, `social_links`, `giving_details`, `media_assets`, `contact_messages`). |
| `GET /api/admin/appearance` | Signed in | Read saved website heading and body fonts. |
| `PUT /api/admin/appearance` | Signed in, CSRF | Save validated heading and body font choices. |
| `POST /api/admin/:collection` | Signed in, CSRF | Create editable content. |
| `PUT /api/admin/:collection/:id` | Signed in, CSRF | Update editable content. |
| `DELETE /api/admin/:collection/:id` | Signed in, CSRF | Delete content; editors cannot read or delete visitor messages. |
| `POST /api/admin/media/upload` | Signed in, CSRF | Validate, optimize, and store an image upload. |
| `GET /api/media/:filename` | Public | Serve a validated stored WebP image. |
| `GET /api/admin/administrators` | Super admin | List administrator profiles (never password hashes). |
| `POST /api/admin/administrators` | Super admin, CSRF | Add an administrator with a hashed password, subject to the five-active-account limit. |
| `PATCH /api/admin/administrators/:id` | Super admin, CSRF | Update profile, role, status, or password. |
| `DELETE /api/admin/administrators/:id` | Super admin, CSRF | Remove an administrator, subject to safeguards. |
| `GET /api/admin/audit-logs` | Signed in | Read recent administrator activity. |

The generic content endpoints accept only collection names and fields defined by the server; SQL identifiers are never taken directly from user input. Errors return a human-readable JSON `error` field. Contact details and giving rows are keyed by UUID, while social platform names and page slugs must be unique.

## Render deployment

1. Push this project to a Git provider connected to Render.
2. Create a Render Blueprint from the repository. `render.yaml` configures a Node web service, `/health` check, private generated session secret, and PostgreSQL database.
3. In the Render service environment, set `APP_ORIGIN` to the actual HTTPS Render service URL (for example `https://your-service.onrender.com`).
4. Set `DATABASE_SSL=true` if required by the database connection provisioned for the service.
5. Deploy. The first server start creates the schema and session table.
6. Create the first admin once the application is running. In the Render web service shell, set `ADMIN_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` for that shell session, then run `npm run admin:create`. Do not add a reusable administrator password to `render.yaml`. If a shell is unavailable, create the initial super-admin through a trusted one-off environment/task connected to the service database; do not add a public bootstrap route.
7. Remove the one-off setup variables, sign in at `/admin`, and configure verified church information.

Render plan availability, database retention, and free-tier terms may change. A free Render subdomain may be available; a custom domain generally requires domain registration and can cost money. Check Render's current pricing and persistence limits before choosing production storage. The database-backed uploads are included in PostgreSQL backups; external image URLs are not copied into the database.

## Development and security notes

- `npm run dev` restarts the server when backend files change.
- `schema.sql` is the canonical table/index definition and adds the department visibility and event-association fields to existing installations. A one-time startup migration hides the superseded sample departments without deleting their records.
- This project deliberately does not enable public CORS, public administrator registration, payment processing, or hardcoded administrator credentials.
- The database is the source of truth for website content. Protect and back up the production PostgreSQL database. The image library stores image bytes in the database; for a larger congregation, a private object-storage service and image CDN may be more appropriate.
- The public location map and directions follow the saved GPS coordinates, falling back to the saved address when coordinates are not set.
