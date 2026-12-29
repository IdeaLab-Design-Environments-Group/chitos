import { type Example, modelOf } from "../design/examples.js";
import { button, text } from "../editor/design-dom.js";
import { DesignPage } from "../editor/design-page.js";
import { el } from "../ui/dom.js";

export interface ExampleGroup {
  title: string;
  intro: string;
  examples: readonly Example[];
}

/** The Examples page: each model, its flat net while it is pointed at or has the focus, opened with a click */
export class DesignExamples {
  readonly page = new DesignPage("examples", "Examples");

  constructor(groups: readonly ExampleGroup[], onPick: (example: Example) => void) {
    for (const { title, intro, examples } of groups) {
      const grid = el("div", "examples-grid");
      grid.append(...examples.map((example) => this.card(example, onPick)));
      this.page.body.append(text("h2", "examples-heading", title), text("p", "examples-intro", intro), grid);
    }
  }

  private card(example: Example, onPick: (example: Example) => void): HTMLElement {
    const card = button("examples-card", "", () => {
      this.page.close();
      onPick(example);
    });
    const art = el("span", "examples-art");
    const model = modelOf(example);
    art.append(picture("examples-folded", model), picture("examples-flat", `${model}-flat`));
    card.append(art, text("span", "examples-title", example.title));
    if (example.about) card.append(text("span", "examples-about", example.about));
    return card;
  }
}

function picture(className: string, name: string): HTMLImageElement {
  const image = el("img", className) as HTMLImageElement;
  image.src = `examples/pictures/${name}.svg`;
  image.alt = "";
  image.loading = "lazy";
  return image;
}
