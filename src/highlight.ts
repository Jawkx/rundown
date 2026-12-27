import { bundledLanguages, codeToTokens, type BundledLanguage } from "shiki";
import { escapeHtml } from "./parse.ts";

/** Highlights the code blocks written in a rundown, and collects the colors used as CSS. */
export class Highlighter {
  readonly #classes = new Map<string, string>();

  /** Code in a language it doesn't know comes back plain. */
  async html(code: string, lang: string): Promise<string> {
    const name = lang.toLowerCase();
    if (!(name in bundledLanguages)) return escapeHtml(code);
    const { tokens } = await codeToTokens(code, {
      lang: name as BundledLanguage,
      themes: { light: "github-light", dark: "github-dark" },
      defaultColor: false,
    });
    return tokens
      .map((row) =>
        row
          .map((token) => {
            const style = Object.entries(token.htmlStyle ?? {})
              .filter(([key]) => /^--shiki-(light|dark)$/.test(key))
              .map(([key, value]) => `${key}:${value}`)
              .join(";");
            const text = escapeHtml(token.content);
            return style === "" || token.content.trim() === "" ? text : `<i class="${this.#class(style)}">${text}</i>`;
          })
          .join(""),
      )
      .join("\n");
  }

  css(): string {
    return [...this.#classes].map(([style, name]) => `.${name}{${style}}`).join("");
  }

  #class(style: string): string {
    const name = this.#classes.get(style) ?? `c${this.#classes.size}`;
    this.#classes.set(style, name);
    return name;
  }
}
