import { element } from "./element.ts";

/** Opens an image at full size when a reader clicks it. */
export function startImages() {
  document.addEventListener("click", (event) => {
    const shot = (event.target as Element).closest?.<HTMLElement>("button.shot");
    if (shot == null) return;
    const dialog = element("dialog", "zoom");
    const image = shot.querySelector("img")!.cloneNode() as HTMLImageElement;
    // The page can hold it at a smaller size than its own.
    image.removeAttribute("width");
    image.removeAttribute("height");
    dialog.append(image);
    dialog.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  });
}
