import { useEffect, useRef, useState } from "react";
import type { Color, GameSnapshot } from "../../shared/types";

export function ChatPanel({
  game,
  me,
  onSend,
}: {
  game: GameSnapshot;
  me: Color | null;
  onSend: (text: string) => Promise<boolean>;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [game.chat.length]);

  const canChat = me !== null;
  return (
    <div className="panel chat-panel">
      <h3 className="panel-title">Table talk</h3>
      <div className="chat" ref={scroller}>
        {game.chat.length === 0 && (
          <p className="muted small pad">Quiet so far. Say something provocative</p>
        )}
        {game.chat.map((m, i) => (
          <div key={i} className={`msg ${m.color === me ? "mine" : ""}`}>
            <span className="msg-who">{m.speaker ?? game.players[m.color].label}</span>
            <span className="msg-text">{m.text}</span>
          </div>
        ))}
      </div>
      {canChat && (
        <form
          className="chat-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!text.trim() || sending) return;
            const message = text;
            setSending(true);
            try {
              if (await onSend(message)) setText((draft) => (draft === message ? "" : draft));
            } finally {
              setSending(false);
            }
          }}
        >
          <input
            value={text}
            maxLength={500}
            placeholder="Message your opponent…"
            onChange={(e) => setText(e.target.value)}
          />
          <button className="button" type="submit" disabled={sending}>
            {sending ? "Sending…" : "Send"}
          </button>
        </form>
      )}
    </div>
  );
}
