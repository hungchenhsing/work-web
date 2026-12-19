# Turnover register → Google Sheet

Syncs **only** the team-visible turnover register (`registers.data.tpl = 'turnover'`) to one Google Sheet. File and photo fields are left out. Every other field is included, with option labels, people names, package paths and related-record titles instead of raw ids.

The column list is read from that register’s field definitions on every sync. Adding, renaming, reordering or removing a column on the website rewrites the sheet header on the next change. A saved view, a private register, and demo mode (no Supabase) do not call this path.

The canonical register is `reg_turnover` when that row is team-visible. Otherwise it is the oldest team register whose template is `turnover`.

## 1. Database

Supabase → **SQL Editor** → paste `supabase/gsheet_turnover.sql` → **Run**. Safe to run again. It does not change row-level security.

If the notices say `pg_net` or `vault` is missing: Database → **Extensions** → enable **pg_net** and **supabase_vault** (Vault), then run the script again.

## 2. Shared secret

Generate one (16+ characters) and keep it out of git, `config.js`, and the sheet’s cells:

```sh
openssl rand -base64 32
```

You will paste the same value in three places: Vault (step 5), the edge function secret (step 3), and the sheet’s script properties (step 4).

## 3. Edge function

From this repo, with the [Supabase CLI](https://supabase.com/docs/guides/cli) logged in and linked to the project:

```sh
supabase secrets set \
  GSHEET_WEBHOOK_SECRET='<the secret>' \
  GSHEET_WEBAPP_URL='https://script.google.com/macros/s/<deployment-id>/exec'

supabase functions deploy gsheet-turnover --no-verify-jwt
```

The database trigger and the sheet have no user JWT; the shared secret is the check. Deploy with `--no-verify-jwt` (or turn **Enforce JWT** off in the dashboard). Do not leave JWT verification on.

`GSHEET_WEBAPP_URL` can be set after step 4. Until it is set, pushes are skipped and **Full resync** from the sheet still works.

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided by Supabase to the function. Do not put the service role key in the sheet or in the repository.

## 4. Google Sheet

1. Create a spreadsheet (or open the one external viewers should use). Share it with them as viewers.
2. **Extensions → Apps Script**. Create two script files and paste:
   - `gsheet/sync-logic.js` → file name `SyncLogic.gs` (remove the default `Code.gs` contents, or replace them)
   - `gsheet/Code.gs` → file name `Code.gs`
3. **Project settings → Script properties**:

   | Property | Value |
   |---|---|
   | `WEBHOOK_SECRET` | the shared secret |
   | `EDGE_URL` | `https://<project-ref>.supabase.co/functions/v1/gsheet-turnover` |

4. **Deploy → New deployment → Web app**.
   - Execute as: **Me**
   - Who has access: **Anyone**
   - Copy the web app URL (`…/exec`).
5. Put that URL in the edge secret `GSHEET_WEBAPP_URL` (step 3) and redeploy is not required for secrets; `supabase secrets set` is enough. If the function was already deployed, the new secret is picked up on the next request.
6. Reload the spreadsheet. **Turnover sync → Full resync from work-web**.

“Anyone” means Google will accept the POST without a Google login. The script still rejects any call whose secret does not match. The web app URL is not enough on its own.

Column A is the record id and is hidden after a sync. Unhide it if you need to reconcile a row. Do not rename the tab `Turnover`; the script writes that sheet.

## 5. Connect the database to the function

SQL Editor, as the project owner (this writes Vault and does not print the secret):

```sql
select public.gsheet_sync_configure(
  'https://<project-ref>.supabase.co/functions/v1/gsheet-turnover',
  '<the secret>'
);
```

Queue one push without waiting for an edit:

```sql
select public.gsheet_sync_ping();
```

`{"queued": true}` means `pg_net` accepted the request. An editor can also call `gsheet_sync_status()` from the API; it returns only whether the URL and secret are set, plus the turnover register id. It never returns the secret.

After a backup restore, the trigger stays quiet on purpose (so a restore does not fire hundreds of pushes). Run `gsheet_sync_ping()` or use the sheet menu.

## What stays in sync afterwards

| Change on the website | Sheet |
|---|---|
| Insert, update, or delete a turnover row | Full rewrite of the turnover sheet |
| Add, rename, reorder, or remove a turnover field | Header and cells follow the new field list |
| Edit an option, the package tree, or a shared list the turnover fields use | Labels update |
| Rename someone in the team directory | People cells update |
| Edit a record that a turnover row links to | That row’s link text updates |
| Edit site works, punch, meetings, TDS, or a private register | No sheet of that register. A linked title can change; nothing else is copied |
| Demo mode | No database, no sync |

Attachment columns (`files` / photos) are not created. A sub-table photo column is skipped. Values that are stored file objects (`path` plus name or size) are blank even if a column type changes later.

Calculated columns that only look up another register (`calc` op `lk`) are left blank so the sheet does not pull that register’s figures. Ordinary calculations (add, days, percent from two fields on the same row) are filled in. Heading rows show the same kind of rollup as the website: status, progress, dates, blocks, disciplines, people, quantities, and owner result.

## Rotate the secret

1. Generate a new value.
2. `select public.gsheet_sync_configure('<edge url>', '<new secret>');`
3. `supabase secrets set GSHEET_WEBHOOK_SECRET='<new secret>'`
4. Update the sheet’s `WEBHOOK_SECRET` script property.

## Tests

```sh
node --test gsheet/sync-logic.test.js gsheet/code.test.js
```

Covers payload shaping, attachment exclusion, column changes, secret checks, and the Apps Script write path against an in-memory sheet.
