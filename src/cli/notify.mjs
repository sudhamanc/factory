// A desktop alert for a person who is not looking at the terminal. Best effort:
// the text is passed as an argument, never as code.
import { execFile } from 'node:child_process';

export function notify(title, text, { platform = process.platform, run = execFile } = {}) {
  const clean = (value) => String(value).replace(/[\p{Cc}\s]+/gu, ' ').replace(/^-+/, '').slice(0, 200);
  const [bin, args] = platform === 'darwin'
    ? ['osascript', ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv) sound name "Glass"', '-e', 'end run', clean(title), clean(text)]]
    : platform === 'linux' ? ['notify-send', ['--', clean(title), clean(text)]] : [];
  if (bin) run(bin, args, { timeout: 5000 }, () => {});
}
