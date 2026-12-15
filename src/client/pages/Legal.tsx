import type { ReactNode } from "react";
import { Link } from "../router";

const UPDATED = "December 15, 2026";
const CONTACT = import.meta.env.VITE_CONTACT_EMAIL as string | undefined;

function Prose({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article className="prose">
      <header className="page-head">
        <h1>{title}</h1>
        <p className="muted small">Last updated {UPDATED}</p>
      </header>
      {children}
      <h2>Contact</h2>
      <p>
        {CONTACT ? (
          <>
            Questions about this page or your data go to <a href={`mailto:${CONTACT}`}>{CONTACT}</a>
            .
          </>
        ) : (
          "Questions about this page or your data go to the site operator."
        )}
      </p>
    </article>
  );
}

export function Privacy() {
  return (
    <Prose title="Privacy">
      <p>
        LLM Chess is a small hobby site for playing chess against language models. This page
        explains what it keeps about you, who else handles it, and how to remove it.
      </p>

      <h2>What we keep</h2>
      <ul>
        <li>
          <strong>Your account.</strong> You sign in with GitHub through Supabase, our sign-in
          provider. GitHub shares your user ID, username, display name, email address and avatar
          with Supabase. Our own records hold your account ID, GitHub username, when you joined and
          when you last visited.
        </li>
        <li>
          <strong>Your games.</strong> Moves and positions, the players and settings you chose, chat
          messages, and the model’s notes, reasoning and tool calls.
        </li>
        <li>
          <strong>Model usage.</strong> For each request to a model: when it happened, which service
          handled it, and what it cost. This is how weekly allowances and the site’s budget are
          enforced.
        </li>
        <li>
          <strong>Your browser.</strong> Local storage holds your sign-in session and your game
          settings. The site uses no advertising or analytics trackers.
        </li>
        <li>
          <strong>Server logs.</strong> Our host processes IP addresses and request details to serve
          the site and keep it running.
        </li>
      </ul>

      <h2>Who can see it</h2>
      <ul>
        <li>
          <strong>Anyone with the link.</strong> A game’s board, moves, player names and result are
          public to anyone who has its link. Listed games also appear in the lobby. You can unlist a
          game when you create it. Chat, notes, reasoning and costs are shown only to you.
        </li>
        <li>
          <strong>Model providers.</strong> To make a model move, the position, move list, your chat
          messages and the model’s notes are sent to OpenRouter and the company that runs that
          model. Some free models are run by services that log prompts or use them for training, so
          keep personal details out of the chat.
        </li>
        <li>
          <strong>Service providers.</strong> Vercel hosts the site, Supabase runs the database and
          sign-in, OpenRouter routes model requests, and GitHub handles sign-in. Each processes data
          only to provide its service.
        </li>
        <li>
          <strong>The site operator.</strong> Admins can see your GitHub username, account ID, game
          count and model spend, to set allowances and stop abuse.
        </li>
      </ul>
      <p>We do not sell your data or use it for advertising.</p>

      <h2>How long we keep it</h2>
      <p>
        Until you delete your account. Deleting it removes your account, your games and your sign-in
        record right away. Records of what model requests cost are kept without any link to you, so
        the site-wide budget stays accurate. Database backups held by our providers expire on their
        own schedule.
      </p>

      <h2>Your choices</h2>
      <p>
        On your <Link href="/account">account page</Link> you can download everything we hold about
        you as a file, or delete your account. You can also revoke the app’s access in your GitHub
        settings under Applications.
      </p>
    </Prose>
  );
}

export function Terms() {
  return (
    <Prose title="Terms">
      <p>
        By using LLM Chess you agree to these terms. They are short because the site is small, free
        and run as a hobby.
      </p>

      <h2>The service</h2>
      <p>
        The site is provided as is, without warranties. It may change, slow down, lose games or stop
        at any time. Model availability depends on outside providers and can change without notice.
      </p>

      <h2>Fair use</h2>
      <ul>
        <li>One account per person.</li>
        <li>
          Do not automate play, overload the service, or try to get around limits and allowances.
        </li>
        <li>Do not use chat to harass anyone or to post unlawful content.</li>
      </ul>
      <p>We may limit or block accounts that break these rules.</p>

      <h2>Model allowances</h2>
      <p>
        Signed-in players get a weekly allowance for some inexpensive models, paid for by the site
        operator. The allowance has no cash value, cannot be transferred, and may change or end at
        any time. The site does not accept payments.
      </p>

      <h2>What models say</h2>
      <p>
        Language models make mistakes, invent things and stay in character. Their moves, notes and
        chat are entertainment, not advice. Personalities are fiction.
      </p>

      <h2>Your games</h2>
      <p>
        You keep whatever rights you have in your chat messages. You let us store and display your
        games as the <Link href="/privacy">privacy page</Link> describes, including showing public
        games to other visitors.
      </p>

      <h2>Credits</h2>
      <p>
        Moves are graded by Stockfish, which is free software under the GNU GPL version 3. The site
        is not affiliated with OpenRouter, the model makers, GitHub or the Stockfish authors.
      </p>
    </Prose>
  );
}
