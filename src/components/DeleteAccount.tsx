import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { arrival, cloud } from '../lib/cloud.ts';
import { explain } from '../lib/cube-client.ts';
import { useAction } from '../lib/hooks.ts';
import { Button, Message } from './ui.tsx';

const WORD = 'delete';

/** Asks for a typed word first, because nothing can bring the account back. */
export function DeleteAccount({ email, onClose }: { email?: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState('');
  const { busy, result, run } = useAction();
  const sure = typed.trim().toLowerCase() === WORD;
  useEffect(() => dialog.current?.showModal(), []);

  const erase = (e: FormEvent) => {
    e.preventDefault();
    if (!sure || busy) return;
    void run(async () => {
      const { error } = await cloud!.rpc('delete_account');
      if (error) throw new Error(explain(error.message));
      arrival.notice = 'Your account and everything in it have been deleted.';
      await cloud!.auth.signOut({ scope: 'local' });
    });
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="delete-title"
      onClose={onClose}
      onCancel={(e) => busy && e.preventDefault()}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-line bg-panel p-6 text-sm text-ink backdrop:bg-black/70"
    >
      <form onSubmit={erase}>
        <h2 id="delete-title" className="text-lg font-semibold">Delete your account?</h2>
        <p className="mt-2 text-dim">
          This permanently deletes {email ? <>the account for <span className="break-words text-ink">{email}</span></> : 'your account'}, with all its tasks, history and settings. A connected cube stops recording. This can't be undone.
        </p>
        <label htmlFor="delete-word" className="mt-5 block">Type <strong className="font-semibold">{WORD}</strong> to confirm</label>
        <input
          id="delete-word"
          autoFocus
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          className="mt-1.5 h-11 w-full rounded-lg border border-line bg-well px-3 text-base text-ink sm:text-sm"
        />
        {result && <div className="mt-3"><Message result={result} /></div>}
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button disabled={busy} onClick={() => dialog.current?.close()}>Cancel</Button>
          <Button kind="danger" type="submit" disabled={!sure || busy}>{busy ? 'Deleting…' : 'Delete my account'}</Button>
        </div>
      </form>
    </dialog>
  );
}
