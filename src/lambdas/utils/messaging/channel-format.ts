import type { ChannelKind } from "./types";

/**
 * The reply model writes Markdown (`**bold**`, `### Heading`, `[text](url)`),
 * but no channel renders Markdown: WhatsApp shows `**x**` with literal
 * asterisks, and Messenger / Instagram have no formatting at all.
 *
 * - WhatsApp: convert to its own syntax (`*bold*`, `_italic_`).
 * - Messenger / Instagram: strip the markers and keep the text.
 */
export function formatForChannel(text: string, channel: ChannelKind): string {
  const bold = channel === "whatsapp" ? (s: string) => `*${s}*` : (s: string) => s;

  return (
    text
      // ### Heading → bold line
      .replace(/^[ \t]{0,3}#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/gm, (_, title: string) =>
        bold(title.replace(/\*\*|__/g, "")),
      )
      // **bold** / __bold__ (not spanning lines)
      .replace(/\*\*([^*\n]+?)\*\*/g, (_, inner: string) => bold(inner))
      .replace(/__([^_\n]+?)__/g, (_, inner: string) => bold(inner))
      // [label](url) → label: url (or just the url when they match)
      .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label: string, url: string) =>
        label === url ? url : `${label}: ${url}`,
      )
  );
}
