import { describe, expect, it } from "vitest";
import { restoreLegacyVideoBlocks, serializeNoteMarkdown, type NoteBlockLike } from "./mediaMarkdown";

/** Minimal stand-in for BlockNote's exporter: plain paragraphs become their text. */
function fakeToMarkdown(blocks: NoteBlockLike[]): string {
  return blocks
    .map((block) => {
      if (block.type === "paragraph") {
        const content = Array.isArray(block.content) ? block.content : [];
        return content.map((item) => (item && typeof item === "object" && "text" in item ? String((item as { text?: unknown }).text ?? "") : "")).join("");
      }
      return `[${block.type}]`;
    })
    .join("\n\n");
}

function textBlock(text: string): NoteBlockLike {
  return { type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] };
}

describe("serializeNoteMarkdown", () => {
  it("leaves markdown-only notes untouched", () => {
    const blocks: NoteBlockLike[] = [{ type: "paragraph", props: {}, content: [{ type: "text", text: "hello", styles: {} }], children: [] }];
    expect(serializeNoteMarkdown(blocks, fakeToMarkdown)).toBe("hello");
  });

  it("keeps plain images as markdown and images without a custom width unchanged", () => {
    const blocks: NoteBlockLike[] = [
      { type: "image", props: { url: "data:image/png;base64,AAAA", name: "plain" }, children: [] },
      { type: "image", props: { url: "data:image/png;base64,AAAA", name: "captioned", caption: "cap" }, children: [] },
    ];
    expect(serializeNoteMarkdown(blocks, fakeToMarkdown)).toBe("[image]\n\n[image]");
  });

  it("serializes a resized image as raw HTML with its width", () => {
    const blocks: NoteBlockLike[] = [
      textBlock("before"),
      { type: "image", props: { url: "data:image/png;base64,AAAA", name: "shot", previewWidth: 260 }, children: [] },
    ];
    const markdown = serializeNoteMarkdown(blocks, fakeToMarkdown);
    expect(markdown).toContain('<img src="data:image/png;base64,AAAA" alt="shot" width="260">');
    expect(markdown).not.toContain("LEXORAMEDIA");
    expect(markdown.startsWith("before")).toBe(true);
  });

  it("preserves a captioned image width and the caption", () => {
    const blocks: NoteBlockLike[] = [
      { type: "image", props: { url: "https://example.com/a.png?x=1&y=2", name: 'a"b', caption: "图 <注>\n第二行", previewWidth: 180.4 }, children: [] },
    ];
    expect(serializeNoteMarkdown(blocks, fakeToMarkdown)).toBe(
      '<figure><img src="https://example.com/a.png?x=1&amp;y=2" alt="a&quot;b" width="180"><figcaption>图 &lt;注&gt;&#10;第二行</figcaption></figure>'
    );
  });

  it("always keeps videos as video blocks with name, caption and width", () => {
    const blocks: NoteBlockLike[] = [
      { type: "video", props: { url: "data:video/mp4;base64,AAAA", name: "clip.mp4" }, children: [] },
      { type: "video", props: { url: "https://example.com/v.mp4", name: "v.mp4", caption: "视频图注", previewWidth: 300 }, children: [] },
    ];
    expect(serializeNoteMarkdown(blocks, fakeToMarkdown)).toBe(
      '<video src="data:video/mp4;base64,AAAA" data-name="clip.mp4" controls></video>\n\n' +
        '<figure><video src="https://example.com/v.mp4" data-name="v.mp4" width="300" controls></video><figcaption>视频图注</figcaption></figure>'
    );
  });

  it("keeps file blocks as file blocks with and without captions", () => {
    const blocks: NoteBlockLike[] = [
      { type: "file", props: { url: "data:text/plain;base64,SGVsbG8=", name: "codes.txt" }, children: [] },
      { type: "file", props: { url: "https://example.com/report.pdf", name: "report.pdf", caption: "报告" }, children: [] },
    ];
    expect(serializeNoteMarkdown(blocks, fakeToMarkdown)).toBe(
      '<embed src="data:text/plain;base64,SGVsbG8=" data-name="codes.txt">\n\n' +
        '<figure><a href="https://example.com/report.pdf">report.pdf</a><figcaption>报告</figcaption></figure>'
    );
  });
});

describe("restoreLegacyVideoBlocks", () => {
  it("turns old video-as-image blocks back into videos, preserving props and nesting", () => {
    const blocks: NoteBlockLike[] = [
      { type: "image", props: { url: "data:video/mp4;base64,AAAA", name: "old.mp4", previewWidth: 320 }, children: [] },
      { type: "image", props: { url: "https://example.com/clip.webm?token=1", name: "remote" }, children: [] },
      { type: "image", props: { url: "data:image/png;base64,AAAA", name: "still" }, children: [] },
      {
        type: "paragraph",
        props: {},
        content: [],
        children: [{ type: "image", props: { url: "https://cdn.example.com/nested.mov", name: "nested" }, children: [] }],
      },
    ];
    const restored = restoreLegacyVideoBlocks(blocks);
    expect(restored[0]).toMatchObject({ type: "video", props: { name: "old.mp4", previewWidth: 320 } });
    expect(restored[1].type).toBe("video");
    expect(restored[2].type).toBe("image");
    expect(restored[3].children?.[0].type).toBe("video");
    // Original input objects are not mutated.
    expect(blocks[0].type).toBe("image");
  });

  it("returns the same array when nothing changed", () => {
    const blocks: NoteBlockLike[] = [{ type: "image", props: { url: "data:image/png;base64,AAAA" }, children: [] }];
    expect(restoreLegacyVideoBlocks(blocks)).toBe(blocks);
  });
});
