import type { ExampleMesh } from "../model/example-meshes.js";
import { button, text } from "./design-dom.js";
import { DesignPage } from "./design-page.js";
import { el } from "./dom.js";

/** The Examples page: a picture per mesh, opened with a click */
export class DesignExamples {
  readonly page = new DesignPage("examples", "Examples");

  constructor(examples: readonly ExampleMesh[], onPick: (example: ExampleMesh) => void) {
    const grid = el("div", "examples-grid");
    grid.append(...examples.map((example) => {
      const card = button("examples-card", "", () => {
        this.page.close();
        onPick(example);
      });
      const picture = el("img") as HTMLImageElement;
      picture.src = `examples/pictures/${example.slug}.svg`;
      picture.alt = "";
      card.append(picture, text("span", "examples-title", example.title));
      return card;
    }));
    this.page.body.append(text("p", "examples-intro", "Each one opens filled with LEDs and a coin cell, ready to route. Undo brings your last design back."), grid);
  }
}
