# CLAUDE.md: IB Paper Finder (read fully before any change)

Private, invite-only web app for Sami's IB tutoring: past papers split into questions, tagged by syllabus topic, plus homework, practice mode and the Transcriber / Oral tab. README.md describes every feature. The owner is not a developer; he reviews by clicking the live site.

- Stack: Vite + TypeScript, static files on GitHub Pages (push to `main` deploys in about 40 s, free). Supabase project `ib-paper-finder` for logins, data and private file storage.
- Database: everything is in `supabase/schema.sql`, one re-runnable script the owner pastes into the Supabase SQL Editor. Add changes to the end of it, written so the whole file can run again safely (`if not exists`, `create or replace`, `drop policy if exists` before `create policy`). Database changes run only after the owner says yes to each one.
- Keep-alive: `.github/workflows/keepalive.yml` (daily read so the free database never pauses). Don't remove it.

## Security rules (non-negotiable)

1. **IB papers are never public.** No PDFs, zips or question text in this repo (`.gitignore` blocks them). Papers and markschemes live only in the private `papers` bucket. Only accounts the owner approved can read anything, and only what `can_see_paper()` allows (homework-only vs full access per person). New sign-ups start `pending` and see nothing.
2. **Row Level Security on every table**, with explicit policies in `schema.sql`. Only the owner (`is_owner()`) writes library data or approves people. Students read only their own progress, homework and submissions. Revoke `anon` on every table that holds papers or student data.
3. **No secrets in this repo or the built site.** The browser only ever gets the Supabase URL and the anon (public) key; RLS protects the data. Never use the service_role key in this app. Real values for GitHub Actions live in repository secrets.
4. **Google AI Studio key (Transcriber):** each user types their own key and it stays in their browser. Never commit a key, never send it anywhere except Google's API, never log it. Free-tier Gemini terms don't allow serving users in the EEA or under 18, so student-facing transcription needs a different setup (see the Tutoring Website project's launch handoff, Task 4).
5. **Downloads:** files open only through short-lived signed links; every page shows the "Shared with <name>" watermark. Don't add plain download links to papers for students. The only exception, asked for by the owner (9 Dec 2026): a "Download PDF" button on the paper page that only the owner sees (`isOwner()`).
6. **Before every push to main:** `npm test` and `npm run build`, then the access checks: `npm i --no-save @electric-sql/pglite@0.6 && node supabase/tests/access.mjs` (anon, pending sign-ups and homework-only students must see no papers or files). Add a check there for every new table or bucket.
