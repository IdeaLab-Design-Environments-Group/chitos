import { type Example, modelOf } from "../design/examples.js";
import { button, el } from "../ui/dom.js";
import { Page } from "../ui/page.js";

export interface ExampleGroup {
  title: string;
  intro: string;
  examples: readonly Example[];
}

/** The Examples page: each model, its flat net while it is pointed at or has the focus, opened with a click */
export function examplesPage(groups: readonly ExampleGroup[], onPick: (example: Example) => void): Page {
  const page = new Page("examples", "Examples");
  const card = (example: Example): HTMLElement => {
    const model = modelOf(example);
    const node = button("examples-card", "", () => {
      page.close();
      onPick(example);
    });
    const art = el("span", "examples-art", picture("examples-folded", model), picture("examples-flat", `${model}-flat`));
    node.append(art, el("span", "examples-title", example.title));
    if (example.about) node.append(el("span", "examples-about", example.about));
    return node;
  };
  for (const { title, intro, examples } of groups) {
    page.body.append(el("h2", "examples-heading", title), el("p", "examples-intro", intro), el("div", "examples-grid", ...examples.map(card)));
  }
  return page;
}

/** Lazy first: a source that is set before starts loading at once */
const picture = (className: string, name: string): HTMLImageElement => el("img", { className, loading: "lazy", src: `examples/pictures/${name}.svg`, alt: "" });
