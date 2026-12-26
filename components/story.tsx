import { memo } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ChevronDown } from "lucide-react";
import type { Message } from "@/lib/types";
import { Die } from "./mark";

export const StoryMessage = memo(function StoryMessage({
  message: m,
  writing,
}: {
  message: Message;
  writing: boolean;
}) {
  if (m.role === "user")
    return (
      <div className="player" aria-label="You">
        {m.content}
      </div>
    );
  return (
    <article id={"turn-" + m.turn_id} className="dm" aria-label="Dungeon Master">
      <div className="speaker">
        <Die size={21} /> Dungeon Master
      </div>
      {m.rolls.length > 0 && (
        <details className="rolls">
          <summary>
            <span>
              {m.rolls
                .map((r) => r.count + "d" + r.sides + " · " + r.values.join(", "))
                .join("  /  ")}
            </span>
            <ChevronDown size={14} />
          </summary>
          {m.rolls.map((r, i) => (
            <p key={i}>
              {r.reason} · {r.count}d{r.sides} → {r.values.join(" + ")}
            </p>
          ))}
        </details>
      )}
      <div className={"prose" + (writing ? " writing" : "")}>
        <Markdown
          remarkPlugins={[remarkGfm]}
          skipHtml
          components={{
            img: () => null,
            a: ({ children }) => <span>{children}</span>,
            table: ({ children }) => (
              <div className="table-wrap">
                <table>{children}</table>
              </div>
            ),
          }}
        >
          {m.content}
        </Markdown>
        {writing && !m.content && (
          <span className="thinking" role="status" aria-label="The DM is writing">
            <i />
            <i />
            <i />
          </span>
        )}
      </div>
    </article>
  );
});
