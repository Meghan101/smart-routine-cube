# Smart Routine Cube

A cube that tracks your time by which side faces up, with a dashboard you sign in to from anywhere. It has a built-in simulator, so it works without any hardware.

**Website:** https://meghan101.github.io/smart-routine-cube/

Its privacy policy is `privacy.html`. Update it, and its date, whenever the app starts storing something new.

Accounts, tasks and history live in a [Supabase](https://supabase.com) cloud database. Each person sees only their own cube.

## See the database

Open the [smart-routine-cube project](https://supabase.com/dashboard/project/syrtewzmhbogaopumrcq/editor) and sign in to Supabase.

| Where | What you see |
|---|---|
| **Authentication › Users** | Everyone with an account |
| **Table Editor › cubes** | One row per person: settings and what their cube is doing now |
| **Table Editor › faces** | The task, goal and category on each side |
| **Table Editor › sessions** | All tracked time |
| **Table Editor › device_keys** | Which accounts have a real cube (only fingerprints of the keys) |

As the project's owner you can see and change everyone's rows there. People using the dashboard can't see each other's.

Anyone can erase their own account from the menu under their picture. To do it for someone who can't sign in, delete them under **Authentication › Users**; their cube, tasks and history go with them.

## Cloud setup

You do this once. For this project, all six steps are done. Google sign-in is published, so anyone with a Google account can use it. Until Google verifies the app's branding, its sign-in page may show the Supabase address instead of the app's name.

1. **Project.** Create a free project at https://supabase.com/dashboard, in the region nearest you.
2. **Database.** Open **SQL Editor**, paste in each file from `supabase/migrations/`, oldest first, and press **Run**.
3. **Address.** Copy the project URL and the *publishable* key from the project's **Connect** button into `.env`.
4. **Allowed addresses.** In **Authentication › URL Configuration**, set **Site URL** to your website's address. Add these under **Redirect URLs**: the website's address, `http://localhost:5199/` and `cubecompanion://signed-in`.
5. **GitHub sign-in.** At https://github.com/settings/developers create an **OAuth App**. Its callback URL is `https://YOUR_PROJECT.supabase.co/auth/v1/callback`. Paste the client ID and secret into **Authentication › Sign In / Providers › GitHub**.
6. **Google sign-in.** At https://console.cloud.google.com/auth/clients create a **Web application** client with the same callback URL as its redirect URI. Paste the client ID and secret into the **Google** provider. Then publish the app under **Audience**, or only the test users you list can sign in.

Email sign-up needs one more thing before other people can use it. Supabase's built-in email only reaches members of your own Supabase team, two messages an hour. Connect an email service under **Authentication › Emails › SMTP Settings**. Google and GitHub sign-in don't need this. Keep **Confirm email** on: without it, someone could claim an address that isn't theirs.

Free projects pause after about a week without use. Open the project in the dashboard to wake it up.

## Put the website online

`npm run build` makes a plain website in `dist/` that any web host can serve. `.github/workflows/deploy.yml` tests it and publishes it to GitHub Pages on every push to `main`. In a copy of this repository, first set **Settings › Pages › Source** to **GitHub Actions**.

## Work on it

Needs Node 23.6 or newer. Run `npm install` first.

| Command | What it does |
|---|---|
| `npm run try` | Runs everything against a throwaway test cloud on this computer. No account needed, nothing is kept |
| `npm run dev` | Runs the dashboard here, using the real cloud from `.env` |
| `npm test` | Runs the tests, including who can see what, on a real Postgres engine |

In `npm run try`, the Google and GitHub buttons sign in made-up people, and "emails" appear at http://127.0.0.1:54321/_outbox.

## The sides

| Position | What happens |
|---|---|
| TOP, RIGHT, BOTTOM or LEFT facing up | Tracks that side's task |
| FRONT (screen down) | Sleeps, nothing is recorded |
| BACK (screen up) | Shows today's totals |

Sessions shorter than 10 seconds are ignored. The simulator only records while a dashboard is open.

## Connect a real cube

Open the **Firmware** tab, create a cube key, and follow the upload steps there. The cube talks straight to the cloud, so it works on any Wi-Fi with internet access. It reports every second while a dashboard is open and every ten seconds otherwise.

## Phone app

The website works in a phone's browser. There is also a small Flutter app in `mobile/`:

```bash
cd mobile && flutter run --dart-define-from-file=../.env
```

## Where things are

| Folder | Contents |
|---|---|
| `src/` | Dashboard and sign-in (React) |
| `shared/` | Side detection, the simulator and statistics |
| `supabase/migrations/` | The database: tables, access rules and functions |
| `firmware/` | ESP32 sketch |
| `mobile/` | Phone app |
| `tests/` | Tests and the test cloud |

Side detection exists twice: in `shared/orientation.ts` and in the sketch. The focus and rest rule also exists twice: in `shared/analytics.ts` and in the migration. Change both copies together.
