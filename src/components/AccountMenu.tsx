import type { User } from '@supabase/supabase-js';
import { LogOut, ShieldCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { cloud } from '../lib/cloud.ts';
import { DeleteAccount } from './DeleteAccount.tsx';

export function AccountMenu({ user }: { user: User }) {
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  const { full_name: name, avatar_url: photo } = user.user_metadata as { full_name?: string; avatar_url?: string };
  const initial = (name || user.email || '?')[0].toUpperCase();

  return (
    <div
      tabIndex={-1}
      className="relative outline-none"
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}
      onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
    >
      <button
        type="button"
        aria-label="Your account"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="grid size-8 place-items-center overflow-hidden rounded-full border border-line bg-raised text-sm font-medium hover:border-faint"
      >
        {photo && !photoFailed ? <img src={photo} alt="" referrerPolicy="no-referrer" onError={() => setPhotoFailed(true)} className="size-full object-cover" /> : initial}
      </button>
      {open && (
        <div className="absolute right-0 mt-2 w-64 rounded-xl border border-line bg-raised p-1.5 text-sm shadow-xl shadow-black/50">
          <div className="px-3 py-2">
            {name && <p className="truncate font-medium">{name}</p>}
            <p className="truncate text-dim">{user.email ?? 'Signed in'}</p>
          </div>
          <a href="privacy.html" target="_blank" className="flex items-center gap-2.5 rounded-lg px-3 py-2.5 hover:bg-line"><ShieldCheck size={16} />Privacy policy</a>
          <button type="button" onClick={() => cloud!.auth.signOut({ scope: 'local' })} className="flex w-full items-center gap-2.5 rounded-lg border-t border-line px-3 py-2.5 text-left hover:bg-line">
            <LogOut size={16} />Sign out
          </button>
          <button type="button" onClick={() => { setOpen(false); setDeleting(true); }} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-bad hover:bg-line">
            <Trash2 size={16} />Delete my account
          </button>
        </div>
      )}
      {deleting && <DeleteAccount email={user.email} onClose={() => setDeleting(false)} />}
    </div>
  );
}
