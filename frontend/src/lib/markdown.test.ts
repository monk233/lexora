import { describe, expect, it } from "vitest";
import { escapeHtml, markdownToPlain, renderMarkdown } from "./markdown";

describe("escapeHtml", () => {
  it("escapes all HTML-significant characters", () => {
    expect(escapeHtml(`<img src=x onerror="alert('x')">`)).toBe(
      "&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt;"
    );
    expect(escapeHtml("Tom & Jerry")).toBe("Tom &amp; Jerry");
  });

  it("treats null and undefined as empty strings", () => {
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(undefined)).toBe("");
  });
});

describe("renderMarkdown", () => {
  it("escapes raw HTML and script tags", () => {
    expect(renderMarkdown('<script>alert("xss")</script>')).toBe(
      "<p>&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;</p>"
    );
    expect(renderMarkdown("<img src=x onerror=alert(1)>")).toBe(
      "<p>&lt;img src=x onerror=alert(1)&gt;</p>"
    );
  });

  it("never emits anchors for non-http(s) URLs", () => {
    for (const url of [
      "javascript:alert",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "ftp://example.com",
      "//evil.example/path",
    ]) {
      const html = renderMarkdown(`[click](${url})`);
      expect(html).not.toContain("<a ");
      expect(html).not.toContain("href=");
    }
    expect(renderMarkdown("[click](javascript:alert)")).toBe("<p>click</p>");
  });

  it("keeps escaped labels escaped inside allowed links", () => {
    expect(renderMarkdown("[<img src=x onerror=alert(1)>](https://example.com)")).toBe(
      '<p><a href="https://example.com" rel="noreferrer noopener" data-external="1">&lt;img src=x onerror=alert(1)&gt;</a></p>'
    );
  });

  it("escapes attribute-breaking quotes in raw HTML", () => {
    const html = renderMarkdown('[x](https://evil.example/"onmouseover="alert(1))');
    expect(html).toBe(
      '<p><a href="https://evil.example/&amp;quot;onmouseover=&amp;quot;alert(1" rel="noreferrer noopener" data-external="1">x</a>)</p>'
    );
    expect(html).not.toContain('onmouseover="');
  });

  it("escapes code fences and protects inline code from markup parsing", () => {
    expect(renderMarkdown("```js\nconst a = 1 < 2;\n```")).toBe(
      "<pre><code>const a = 1 &lt; 2;</code></pre>"
    );
    expect(renderMarkdown("`**not bold**`")).toBe("<p><code>**not bold**</code></p>");
    expect(renderMarkdown("`<b>tag</b>`")).toBe("<p><code>&lt;b&gt;tag&lt;/b&gt;</code></p>");
  });

  it("renders basic inline Markdown", () => {
    expect(renderMarkdown("Hello **bold** and *em* and ~~gone~~ and `code <b>`.")).toBe(
      "<p>Hello <strong>bold</strong> and <em>em</em> and <del>gone</del> and <code>code &lt;b&gt;</code>.</p>"
    );
    expect(renderMarkdown("__strong__ and _emphasis_")).toBe(
      "<p><strong>strong</strong> and <em>emphasis</em></p>"
    );
  });

  it("renders headings, paragraphs, line breaks and horizontal rules", () => {
    expect(renderMarkdown("# Title\n\n## Subtitle\n\nline1\nline2\n\n---")).toBe(
      "<h1>Title</h1><h2>Subtitle</h2><p>line1<br>line2</p><hr>"
    );
  });

  it("renders unordered and ordered lists", () => {
    expect(renderMarkdown("- one\n- two\n\n1. first\n2. second")).toBe(
      "<ul><li>one</li><li>two</li></ul><ol><li>first</li><li>second</li></ol>"
    );
  });

  it("renders blockquotes with line breaks", () => {
    expect(renderMarkdown("> line1\n> line2")).toBe("<blockquote>line1<br>line2</blockquote>");
  });

  it("renders aligned tables and inline Markdown inside cells", () => {
    const markdown = [
      "| Name | Score |",
      "| :--- | ---: |",
      "| **A** | 10 |",
      "| B | 20 |",
    ].join("\n");
    expect(renderMarkdown(markdown)).toBe(
      '<table><thead><tr><th class="align-left">Name</th><th class="align-right">Score</th></tr></thead><tbody><tr><td class="align-left"><strong>A</strong></td><td class="align-right">10</td></tr><tr><td class="align-left">B</td><td class="align-right">20</td></tr></tbody></table>'
    );
  });

  it("renders safe links with escaped query strings", () => {
    expect(renderMarkdown("[docs](https://example.com/a?x=1&y=2)")).toBe(
      '<p><a href="https://example.com/a?x=1&amp;y=2" rel="noreferrer noopener" data-external="1">docs</a></p>'
    );
    expect(renderMarkdown("[<img src=x onerror=alert(1)>](https://example.com)")).toBe(
      '<p><a href="https://example.com" rel="noreferrer noopener" data-external="1">&lt;img src=x onerror=alert(1)&gt;</a></p>'
    );
  });

  it("treats null and undefined as empty input", () => {
    expect(renderMarkdown(null)).toBe("");
    expect(renderMarkdown(undefined)).toBe("");
    expect(renderMarkdown("")).toBe("");
  });
});

describe("markdownToPlain", () => {
  it("strips Markdown syntax to plain text", () => {
    const markdown = [
      "# Title",
      "",
      "Some **bold** and *em* and ~~gone~~ and `code`.",
      "",
      "- item one",
      "- item two",
      "",
      "1. first",
      "2. second",
      "",
      "> quote",
      "",
      "[link](https://example.com)",
      "",
      "| A | B |",
      "| --- | --- |",
      "| 1 | 2 |",
    ].join("\n");
    expect(markdownToPlain(markdown)).toBe(
      "Title\n\nSome bold and em and gone and code.\nitem one\nitem two\nfirst\nsecond\nquote\n\nlink\n\nA   B\n\n1   2"
    );
  });

  it("unwraps fenced and inline code without rendering HTML", () => {
    expect(markdownToPlain("```js\nconst a = 1 < 2;\n```")).toBe("const a = 1 < 2;");
    expect(markdownToPlain("`**not bold**`")).toBe("not bold");
  });

  it("keeps the link label and drops the URL", () => {
    expect(markdownToPlain("[docs](https://example.com/a?x=1&y=2)")).toBe("docs");
    expect(markdownToPlain("[click](javascript:alert)")).toBe("click");
  });

  it("collapses excess blank lines and trims whitespace", () => {
    expect(markdownToPlain("  a  \r\n\r\n\r\n\r\n  b  ")).toBe("a\n\nb");
    expect(markdownToPlain(null)).toBe("");
    expect(markdownToPlain(undefined)).toBe("");
  });
});
