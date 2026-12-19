import { useEffect, useState } from "react";
import {
  Badge,
  Button as RareButton,
  Input,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@rare-ui/core";
import { Moon, Sun } from "lucide-react";

import { Button } from "@/components/ui/button";

const swatches = [
  { label: "纸面 / Paper", className: "bg-card border border-border" },
  { label: "画布 / Canvas", className: "bg-background border border-border" },
  { label: "朱砂 / Accent", className: "bg-primary" },
  { label: "浅染 / Accent soft", className: "bg-accent border border-border" },
];

/**
 * P0 design lab: proves that Rare UI and shadcn-style components share one
 * warm paper/ink token layer. It is a development surface, never a shipped
 * window entry.
 */
export function DesignLab() {
  const [theme, setTheme] = useState<"light" | "dark">("light");

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  return (
    <main className="mx-auto flex min-h-full w-full max-w-4xl flex-col gap-5 px-8 py-10 font-ui">
      <header className="rounded-3xl border border-border bg-card p-8 shadow-float">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div>
            <Badge color="brand" variant="pill">
              R2 · design lab
            </Badge>
            <h1 className="mt-4 font-display text-3xl font-semibold tracking-tight text-foreground">
              纸面与墨，清晰先行。
            </h1>
            <p className="mt-2 max-w-xl text-sm leading-6 text-ink-muted">
              Rare UI 的度量与组件，加一层属于 Lexora 的暖色纸面与朱砂强调色。
              这里是新窗口的设计底座，不是最终界面。
            </p>
          </div>
          <RareButton
            hierarchy="secondary-gray"
            size="sm"
            leadingIcon={theme === "light" ? <Moon size={14} /> : <Sun size={14} />}
            onClick={() => setTheme(theme === "light" ? "dark" : "light")}
          >
            {theme === "light" ? "切换到深色" : "切换到浅色"}
          </RareButton>
        </div>

        <div className="mt-8 flex flex-wrap items-center gap-2">
          <RareButton hierarchy="primary" size="md">
            Rare 保存
          </RareButton>
          <RareButton hierarchy="secondary-gray" size="md">
            Rare 次要
          </RareButton>
          <RareButton hierarchy="tertiary-gray" size="sm">
            Rare 文字动作
          </RareButton>
          <RareButton hierarchy="primary" size="sm" loading>
            Rare 加载中
          </RareButton>
          <RareButton hierarchy="primary" size="sm" disabled>
            Rare 禁用
          </RareButton>
          <Badge color="success" variant="pill">
            已保存
          </Badge>
          <Badge color="gray" variant="pill">
            zh / en
          </Badge>
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <Input label="术语表名称" placeholder="例如：产品设计" hint="Rare UI Input" />
          <div className="flex items-center">
            <Switch size="md" defaultChecked label="跟随系统主题" />
          </div>
        </div>
      </header>

      <section className="rounded-3xl border border-border bg-card p-6 shadow-float">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">
              shadcn 基础层
            </h2>
            <p className="mt-1 text-xs text-ink-muted">
              通过 Tailwind 与 Lexora 语义 token 对接，补足 Rare UI 的精控场景。
            </p>
          </div>
          <code className="rounded-lg bg-muted px-2 py-1 font-mono text-[11px] text-ink-secondary">
            data-theme = {theme}
          </code>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <Button>shadcn 默认</Button>
          <Button variant="outline">shadcn 描边</Button>
          <Button variant="ghost">shadcn 幽灵</Button>
          <Button variant="destructive" size="sm">
            shadcn 删除
          </Button>
          <Button variant="outline" size="icon" aria-label="shadcn 图标按钮">
            <Sun size={16} />
          </Button>
          <Button disabled>shadcn 禁用</Button>
        </div>
      </section>

      <Tabs
        defaultValue="overview"
        className="rounded-3xl border border-border bg-card p-6 shadow-float"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="overview">总览</TabsTrigger>
            <TabsTrigger value="tokens">色板</TabsTrigger>
          </TabsList>
          <span className="text-xs text-ink-muted">Rare UI Tabs</span>
        </div>
        <TabsContent value="overview" className="pt-5">
          <p className="max-w-2xl text-sm leading-7 text-ink-secondary">
            每个窗口只加载自己的 React bundle；尚未迁移的窗口仍由旧静态前端提供。
            两者共用同一套 Tauri IPC，但样式与事件互不污染。
          </p>
          <div className="mt-4 grid gap-2 sm:grid-cols-3">
            {["同一 token 源", "真实 Tauri 回归", "按窗口切流与回退"].map((item) => (
              <div
                key={item}
                className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-ink-secondary"
              >
                {item}
              </div>
            ))}
          </div>
        </TabsContent>
        <TabsContent value="tokens" className="pt-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {swatches.map((swatch) => (
              <div key={swatch.label} className="space-y-2">
                <div className={`h-16 rounded-xl ${swatch.className}`} aria-hidden="true" />
                <p className="text-xs text-ink-muted">{swatch.label}</p>
              </div>
            ))}
          </div>
        </TabsContent>
      </Tabs>
    </main>
  );
}
