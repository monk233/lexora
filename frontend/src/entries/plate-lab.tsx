import "@rare-ui/core/styles.layer.css";
import "../styles/globals.css";
import "../styles/taste.css";
import "../styles/plate-lab.css";

import { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { createPlateEditor, Plate, PlateContent, usePlateEditor } from "platejs/react";
import type { Value } from "platejs";
import { MarkdownPlugin } from "@platejs/markdown";

import { initTasteTheme } from "@/lib/taste/theme";
import { NOTES_PLATE_PLUGINS } from "@/components/notes/plate-kit";

initTasteTheme();

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const SAMPLE = [
  "# 产品评审纪要", "",
  "把复杂留在幕后，让每一次记录都**自然、清晰**。这是一段普通正文，带有 [参考链接](https://example.com) 与 `inline code`。", "",
  "## 待办与清单", "",
  "- [x] 统一标题层级与正文行高", "- [ ] 替换工具栏为紧凑浮动胶囊", "  - 嵌套子项：细节克制", "- 另一条无序列表", "",
  "1. 先确认信息结构", "2. 再打磨交互细节", "3. 最后校准明暗主题", "",
  "> 好的工具应该安静地退到内容之后。", "",
  "```ts", "const layout = { radius: 10, gap: 6 };", "export type Layout = typeof layout;", "```", "",
  "| 组件 | 状态 | 方向 |", "| --- | --- | --- |", "| 浮动工具栏 | 待打磨 | 紧凑胶囊 |", "| 斜线菜单 | 待打磨 | 分组卡片 |", "",
  "---", "",
  `![示例图.png](${PNG})`, "",
  "### 三级标题", "",
  "选中这段文字可以唤起浮动工具栏。", "",
].join("\n");

function PlateLab() {
  const initial = useRef<Value | null>(null);
  if (!initial.current) {
    const tmp = createPlateEditor({ plugins: NOTES_PLATE_PLUGINS });
    initial.current = tmp.getApi(MarkdownPlugin).markdown.deserialize(SAMPLE);
  }
  const editor = usePlateEditor({ plugins: NOTES_PLATE_PLUGINS, value: initial.current });

  useEffect(() => {
    (window as unknown as Record<string, unknown>).__plateLab = {
      editor,
      getValue: () => editor.children,
      getMarkdown: () => editor.getApi(MarkdownPlugin).markdown.serialize(),
      setMarkdown: (md: string) => editor.tf.setValue(editor.getApi(MarkdownPlugin).markdown.deserialize(md)),
    };
  }, [editor]);

  return (
    <Plate
      editor={editor}
      onChange={({ value }) => {
        const w = window as unknown as Record<string, unknown>;
        w.__plateValue = value;
        w.__plateChanges = ((w.__plateChanges as number) || 0) + 1;
      }}
    >
      <div className="plate-lab-shell">
        <PlateContent className="plate-lab-content" disableDefaultStyles placeholder="开始记录…" />
      </div>
    </Plate>
  );
}

createRoot(document.getElementById("root")!).render(<PlateLab />);
