import type { ExampleMesh } from "../model/example-meshes.js";
import { button, text } from "./design-dom.js";
import { DesignPage } from "./design-page.js";
import { el } from "./dom.js";

/** The Examples page: each solid, its flat net while it is pointed at or has the focus, opened with a click */
export class DesignExamples {
  readonly page = new DesignPage("examples", "Examples");

  constructor(examples: readonly ExampleMesh[], onPick: (example: ExampleMesh) => void) {
    const grid = el("div", "examples-grid");
    grid.append(...examples.map((example) => {
      const card = button("examples-card", "", () => {
        this.page.close();
        onPick(example);
      });
      const art = el("span", "examples-art");
      art.append(picture("examples-folded", example.slug), picture("examples-flat", `${example.slug}-flat`));
      card.append(art, text("span", "examples-title", example.title));
      return card;
    }));
    this.page.body.append(text("p", "examples-intro", "Point at one to see its flat net. It opens filled with LEDs and a coin cell, ready to route; Undo brings your last design back."), grid);
  }
}

function picture(className: string, name: string): HTMLImageElement {
  const image = el("img", className) as HTMLImageElement;
  image.src = `examples/pictures/${name}.svg`;
  image.alt = "";
  return image;
}
