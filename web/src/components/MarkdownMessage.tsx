import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

const ZERO_WIDTH = /[\u200B\u200C\u200D\u2060\uFEFF]/g;
const BULLET_LINE = /^(\s*)[•·▪◦‣]\s+/;

function isHeading(line: string) {
  return /^#{1,6}\s+/.test(line);
}

function isTableRow(line: string) {
  return /^\s*\|/.test(line);
}

/**
 * Planner replies are GitHub-flavored markdown, but models sometimes emit
 * "•" bullets, word-joiner characters, and headings/tables without the blank
 * lines markdown needs. Normalize those so the output renders as intended.
 */
export function normalizeMarkdown(input: string): string {
  const cleaned = input
    .replace(/\r\n?/g, "\n")
    .replace(ZERO_WIDTH, "")
    .replace(/\u00A0/g, " ");

  const lines = cleaned.split("\n").map((raw) => {
    const line = raw.replace(/[ \t]+$/, "");
    const bullet = line.match(BULLET_LINE);
    if (bullet) {
      return `${bullet[1]}- ${line.slice(bullet[0].length)}`;
    }
    return line;
  });

  const spaced: string[] = [];
  let previousWasTable = false;

  for (const line of lines) {
    const heading = isHeading(line);
    const table = isTableRow(line);
    const previous = spaced[spaced.length - 1];

    if (heading && previous !== undefined && previous.trim() !== "") {
      spaced.push("");
    }
    if (table && !previousWasTable && previous !== undefined && previous.trim() !== "") {
      spaced.push("");
    }

    spaced.push(line);

    if (heading) {
      spaced.push("");
    }
    previousWasTable = table;
  }

  return spaced.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function MarkdownMessage({ content }: { content: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
          table: ({ children }) => (
            <div className="markdown-table">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {normalizeMarkdown(content)}
      </ReactMarkdown>
    </div>
  );
}
