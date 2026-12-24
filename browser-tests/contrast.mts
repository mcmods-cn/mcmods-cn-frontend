import type { Locator } from "playwright";

export async function contrast(element: Locator) {
  return element.evaluate(target => {
    const parse = (value: string) => {
      const channels = value.match(/[\d.]+/g)?.map(Number);
      if (!channels || channels.length < 3) throw new Error(`Unexpected computed color: ${value}`);
      return channels;
    };
    const composite = (front: number[], back: number[]) => {
      const alpha = front[3] ?? 1;
      return front.slice(0, 3).map((channel, index) => alpha * channel + (1 - alpha) * back[index]);
    };
    const backgrounds: number[][] = [];
    let ancestor: Element | null = target;
    while (ancestor) {
      backgrounds.push(parse(getComputedStyle(ancestor).backgroundColor));
      ancestor = ancestor.parentElement;
    }
    let background = [255, 255, 255];
    for (const layer of backgrounds.reverse()) background = composite(layer, background);
    const foreground = composite(parse(getComputedStyle(target).color), background);
    const luminance = (rgb: number[]) => rgb.reduce((sum, channel, index) => {
      const normalized = channel / 255;
      const linear = normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
      return sum + linear * [0.2126, 0.7152, 0.0722][index];
    }, 0);
    const front = luminance(foreground);
    const back = luminance(background);
    return { fontSize: getComputedStyle(target).fontSize, text: target.textContent?.trim().slice(0, 100),
      computedTheme: document.documentElement.classList.contains("dark") ? "dark" : "light", foreground, background, ratio: (Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05) };
  });
}
