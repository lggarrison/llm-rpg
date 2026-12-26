// Resolve a stated clock reading against the running campaign day. Ignore
// schedules and conditionals. Use travel estimates only to disambiguate days.
const hourNames = [
  "twelve",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
];
function times(text: string) {
  return [...text.matchAll(/\b(0?[1-9]|1[0-2])(?::([0-5]\d))?(?::([0-5]\d))?\s*([ap])\.?m\b/gi)];
}
function seconds(match: RegExpMatchArray) {
  return (
    ((Number(match[1]) % 12) + (match[4].toLowerCase() === "p" ? 12 : 0)) * 3600 +
    Number(match[2] ?? 0) * 60 +
    Number(match[3] ?? 0)
  );
}
function reportedTime(content: string, action: string, arrival: boolean) {
  const reply = content.replace(/[*_]/g, "").toLowerCase();
  for (const match of times(reply).reverse()) {
    const prefix = reply
      .slice(0, match.index)
      .split(/[.!?\n]/)
      .at(-1)!
      .trim();
    if (/\b(?:could|would|will|might|if|until|tomorrow|yesterday|before|after|by)\b/.test(prefix))
      continue;
    const heading = match.index === 0 && /^\s*(?:[.—–-]|\n|$)/.test(reply.slice(match[0].length));
    if (
      heading ||
      /^(?:at|it(?: is|['’]s)(?: now)?|the time is|now|paused at)$/.test(prefix) ||
      /\b(?:arrive|arrives|arrived|reach|enter|clock reads|clock shows)\b[^.?!]*\bat$/.test(prefix)
    )
      return seconds(match);
  }
  const reading = reply
    .trim()
    .match(/^(?:at |it(?: is|['’]s) (?:now )?)(\d{1,2}):([0-5]\d)(?![:\d]|\s*[ap]\.?m\b)/);
  if (reading) {
    const confirmed = times(action).find(
      (t) => Number(t[1]) === Number(reading[1]) && t[2] === reading[2] && !t[3],
    );
    if (confirmed) return seconds(confirmed);
  }
  // “At nine, you enter…” confirms the hour in an explicit arrival request.
  // A player's proposed time alone is never proof that the trip happened.
  if (arrival) {
    for (const match of times(action).reverse()) {
      const time = seconds(match);
      if (
        time % 3600 === 0 &&
        new RegExp("^(?:at )?" + hourNames[(time / 3600) % 12] + "[, .]").test(reply.trim()) &&
        /\b(?:arriv(?:e|ed|ing)|reach(?:ing)?|enter(?:ing)?)\b[^.!?]*\bat\s*$/i.test(
          action.slice(0, match.index),
        )
      )
        return time;
    }
  }
}

export function storyElapsed(
  clock: number,
  estimated: number,
  reply: string,
  action: string,
  arrival: boolean,
) {
  const time = reportedTime(reply, action, arrival);
  if (time === undefined) return estimated;
  if (!arrival && !estimated && clock && !times(action).some((t) => seconds(t) === time)) return 0;
  const day = 86400;
  const delta = time - (clock % day);
  const days = Math.round((estimated - delta) / day);
  const elapsed = delta + Math.max(0, days) * day;
  // Do not rewind the clock for a passing reference to an earlier time.
  return elapsed >= 0 ? elapsed : estimated;
}
