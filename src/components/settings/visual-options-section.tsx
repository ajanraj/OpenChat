import { MessageContent } from "@/components/prompt-kit/message";
import { Label } from "@/components/ui/label";
import { ThemeFontControls } from "@/components/ui/theme-font-controls";
import { ThemeSelector } from "@/components/ui/theme-selector";
import { useEditorStore } from "@/lib/store/editor-store";

// Rendered by the chat's markdown renderer, so the preview matches real replies.
const ASSISTANT_PREVIEW = `Sure, here you go:

\`\`\`python
def greet(name):
    print(f"Hello, {name}!")

if __name__ == "__main__":
    greet("world")
\`\`\``;

export function VisualOptionsSection() {
  const themeState = useEditorStore((state) => state.themeState);
  const updateFont = useEditorStore((state) => state.updateFont);

  return (
    <section className="space-y-4">
      <h1 className="font-semibold text-2xl tracking-tight">Visual Options</h1>

      {/* Theme Card */}
      <div className="rounded-xl border bg-card p-4">
        <div className="space-y-3">
          <div>
            <Label className="font-medium text-sm" htmlFor="theme-selector">
              Theme
            </Label>
            <p className="mt-1 text-muted-foreground text-xs">
              Choose a visual theme that affects the overall appearance and color scheme.
            </p>
          </div>
          <ThemeSelector />
        </div>
      </div>

      {/* Font Controls */}
      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-[1fr_480px]">
        <div className="min-w-0 rounded-xl border bg-card p-4">
          <ThemeFontControls
            onFontChange={updateFont}
            themeStyles={themeState.styles[themeState.currentMode]}
          />
        </div>
        <div className="rounded-xl border bg-card p-4">
          <div className="space-y-3">
            <h3 className="font-medium text-sm">Fonts Preview</h3>
            <div className="rounded-lg border border-dashed bg-background p-4">
              <div>
                {/* User message (right aligned) */}
                <div className="flex justify-end">
                  <div className="inline-block max-w-[78%] whitespace-pre-line break-words rounded-xl bg-accent px-5 py-2.5 text-left font-sans leading-relaxed shadow-sm">
                    Can you write me a simple hello world program?
                  </div>
                </div>
                {/* Assistant message (left aligned) */}
                <MessageContent className="mt-4 bg-transparent p-0 font-sans leading-relaxed" markdown>
                  {ASSISTANT_PREVIEW}
                </MessageContent>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
