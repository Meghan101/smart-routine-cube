import { createClient } from '@supabase/supabase-js';

// Both values are public: they say which project to talk to. What someone can see or change is
// decided by the database rules in supabase/migrations, after they sign in.
export const cloudUrl: string = import.meta.env.VITE_SUPABASE_URL ?? '';
export const cloudKey: string = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '';

function readArrival(): string {
  const url = new URL(location.href);
  const given = [url.searchParams, new URLSearchParams(url.hash.slice(1))].find((p) => p.has('error'));
  if (!given) return url.searchParams.has('code') ? 'That link only works in the browser you asked for it from. Sign in here, or ask for a new link.' : '';
  history.replaceState(null, '', url.pathname);   // so a reload doesn't show it again
  if (given.get('error_code') === 'otp_expired') return 'That link has expired or was already used. Ask for a new one.';
  return given.get('error') === 'access_denied' ? 'Sign-in was cancelled.' : (given.get('error_description') ?? 'Sign-in did not work. Try again.');
}

/** What the sign-in page should say first: why Google, GitHub or an emailed link didn't sign someone in, or that their account is gone. */
export const arrival = { problem: readArrival(), notice: '' };

/** Null until the project address is filled in (see README, "Cloud setup"). */
export const cloud = cloudUrl && cloudKey ? createClient(cloudUrl, cloudKey, { auth: { flowType: 'pkce' } }) : null;

/** Where Google, GitHub and emailed links send people back to. */
export const homeUrl = () => location.origin + location.pathname;
