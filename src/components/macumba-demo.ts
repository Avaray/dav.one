// Client-side Macumba demo logic. Framework-agnostic: the Astro component
// renders the markup, this script wires it up and lazy-loads the WASM
// module from the `macumba` npm package only when a conversion runs.
// The browser decodes the image via Canvas; nothing is uploaded.

type Engine = "mono" | "color";
type MacumbaModule = typeof import("macumba");

// Highest published release of each minor line. The latest (0.3.0) is
// bundled from the npm dependency; older engines load on demand from
// the jsDelivr CDN so visitors can compare how the tracing evolved.
// All three expose the same convertMono/convertColor API.
export const MACUMBA_VERSIONS = ["0.3.0", "0.2.2", "0.1.1"] as const;
export type MacumbaVersion = (typeof MACUMBA_VERSIONS)[number];

const modulePromises = new Map<MacumbaVersion, Promise<MacumbaModule>>();

function loadMacumba(version: MacumbaVersion): Promise<MacumbaModule> {
  let promise = modulePromises.get(version);
  if (!promise) {
    promise = (async () => {
      const mod: MacumbaModule =
        version === "0.3.0"
          ? await import("macumba")
          : await import(
              /* @vite-ignore */
              `https://cdn.jsdelivr.net/npm/macumba@${version}/pkg/macumba.js`
            );
      // wasm-pack (web target) init: fetches macumba_bg.wasm next to
      // the glue module. For the bundled build Vite emits it as an
      // asset (in dev the package is excluded from optimizeDeps, see
      // astro.config.mjs); for CDN builds the relative URL resolves
      // on jsDelivr, which serves the .wasm with CORS headers.
      await mod.default();
      return mod;
    })();
    modulePromises.set(version, promise);
  }
  return promise;
}

function el<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`Macumba demo: missing ${selector}`);
  return found;
}


type Rgb = [number, number, number];

interface DetectedColors {
  /** Dominant color along the image edges; null when edges are transparent. */
  background: Rgb | null;
  /** Dominant color contrasting with the background (the subject). */
  foreground: Rgb | null;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function medianColor(pixels: Rgb[]): Rgb | null {
  if (pixels.length === 0) return null;
  return [
    median(pixels.map((p) => p[0])),
    median(pixels.map((p) => p[1])),
    median(pixels.map((p) => p[2])),
  ];
}

function luminance([r, g, b]: Rgb): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function cssColor([r, g, b]: Rgb): string {
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Sample the uploaded raster: background from a border frame (corners and
 * edges), foreground from pixels that clearly contrast with it. Used to
 * paint the SVG preview like the original instead of trusting theme
 * colors, which can remap Tailwind's white/black and invert the preview.
 */
export function detectColors(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): DetectedColors {
  const border: Rgb[] = [];
  const all: Rgb[] = [];
  let borderTotal = 0;
  let borderTransparent = 0;
  const frame = Math.max(1, Math.round(Math.min(width, height) * 0.02));
  const stride = Math.max(1, Math.floor(Math.sqrt((width * height) / 200000)));
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const i = (y * width + x) * 4;
      const alpha = data[i + 3];
      const onBorder =
        x < frame || y < frame || x >= width - frame || y >= height - frame;
      if (onBorder) {
        borderTotal++;
        if (alpha < 128) borderTransparent++;
      }
      if (alpha < 128) continue;
      const pixel: Rgb = [data[i], data[i + 1], data[i + 2]];
      all.push(pixel);
      if (onBorder) border.push(pixel);
    }
  }
  const background =
    borderTotal > 0 && borderTransparent / borderTotal > 0.5
      ? null
      : medianColor(border);
  let foreground: Rgb | null;
  if (background) {
    const contrasting = all.filter(
      (p) =>
        Math.abs(p[0] - background[0]) +
          Math.abs(p[1] - background[1]) +
          Math.abs(p[2] - background[2]) >
        120,
    );
    foreground = medianColor(contrasting);
  } else {
    foreground = medianColor(all);
  }
  return { background, foreground };
}

export function initMacumbaDemo(root: HTMLElement): void {
  const drop = el<HTMLElement>(root, "[data-macumba-drop]");
  const fileInput = el<HTMLInputElement>(root, "[data-macumba-file]");
  const engineSelect = el<HTMLSelectElement>(root, "[data-macumba-engine]");
  const versionSelect = el<HTMLSelectElement>(root, "[data-macumba-version]");
  const canvasSize = el<HTMLInputElement>(root, "[data-macumba-canvas]");
  const padding = el<HTMLInputElement>(root, "[data-macumba-padding]");
  const cleanup = el<HTMLInputElement>(root, "[data-macumba-cleanup]");
  const maxColors = el<HTMLInputElement>(root, "[data-macumba-max-colors]");
  const preserveFraming = el<HTMLInputElement>(
    root,
    "[data-macumba-preserve-framing]",
  );
  const monoOptions = el<HTMLElement>(root, "[data-macumba-mono-options]");
  const colorOptions = el<HTMLElement>(root, "[data-macumba-color-options]");
  const colorWarning = el<HTMLElement>(
    root,
    "[data-macumba-color-warning]",
  );
  const srcImg = el<HTMLImageElement>(root, "[data-macumba-src]");
  const originalPreview = el<HTMLElement>(
    root,
    "[data-macumba-original-preview]",
  );
  const preview = el<HTMLElement>(root, "[data-macumba-preview]");
  const out = el<HTMLElement>(root, "[data-macumba-out]");
  const status = el<HTMLElement>(root, "[data-macumba-status]");
  const report = el<HTMLElement>(root, "[data-macumba-report]");
  const download = el<HTMLAnchorElement>(root, "[data-macumba-download]");
  const copy = el<HTMLButtonElement>(root, "[data-macumba-copy]");

  let currentFile: File | null = null;
  // True once the visitor drops/picks their own file; until then the
  // demo shows a per-engine sample (miner for Mono, ramen for Color)
  // and switching engines swaps the sample.
  let userProvided = false;
  let currentSvg = "";
  let downloadUrl: string | null = null;

  const syncOptions = () => {
    const engine = engineSelect.value as Engine;
    monoOptions.hidden = engine !== "mono";
    colorOptions.hidden = engine !== "color";
    // Macumba Color is a work in progress and very unstable; say so
    // loudly whenever it is selected.
    colorWarning.hidden = engine !== "color";
  };


  function applyPreviewColors(colors: DetectedColors, engine: Engine): void {
    // Inline styles only: blog theme variables can remap Tailwind color
    // utilities (bg-white/text-black), inverting the mono preview.
    if (colors.background) {
      originalPreview.style.backgroundColor = cssColor(colors.background);
    } else {
      originalPreview.style.backgroundColor = "transparent";
    }
    if (engine !== "mono") {
      preview.style.backgroundColor = "#ffffff";
      preview.style.color = "#000000";
      out.style.color = "#000000";
      return;
    }
    const { background, foreground } = colors;
    if (background && foreground) {
      // The mono shape is the dark class of pixels, so paint the fill
      // with the darker detected color on the lighter one. That matches
      // the original for both black-on-white and white-on-black inputs.
      const dark =
        luminance(background) < luminance(foreground) ? background : foreground;
      const light = dark === background ? foreground : background;
      preview.style.backgroundColor = cssColor(light);
      preview.style.color = cssColor(dark);
      out.style.color = cssColor(dark);
    } else if (foreground) {
      // Transparent background: checkerboard, subject in its own color.
      preview.style.backgroundColor = "#ffffff";
      preview.style.backgroundImage =
        "repeating-conic-gradient(#dddddd 0% 25%, #ffffff 0% 50%)";
      preview.style.backgroundSize = "24px 24px";
      preview.style.color = cssColor(foreground);
      out.style.color = cssColor(foreground);
      return;
    } else {
      preview.style.backgroundColor = "#ffffff";
      preview.style.color = "#000000";
      out.style.color = "#000000";
    }
    preview.style.backgroundImage = "";
  }

  async function convert(): Promise<void> {
    if (!currentFile) return;
    const engine = engineSelect.value as Engine;
    status.textContent = "Casting…";
    try {
      const macumba = await loadMacumba(versionSelect.value as MacumbaVersion);
      const bitmap = await createImageBitmap(currentFile);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas 2D is not available");
      ctx.drawImage(bitmap, 0, 0);
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      applyPreviewColors(detectColors(data, canvas.width, canvas.height), engine);
      const base = {
        canvasSize: Number(canvasSize.value) || 512,
        paddingRatio: (Number(padding.value) || 0) / 100,
        preserveFraming: preserveFraming.checked,
      };
      const started = performance.now();
      const result =
        engine === "mono"
          ? macumba.convertMono(new Uint8Array(data), canvas.width, canvas.height, {
              ...base,
              minComponentArea: Number(cleanup.value) || 0,
              minHoleArea: Number(cleanup.value) || 0,
            })
          : macumba.convertColor(new Uint8Array(data), canvas.width, canvas.height, {
              ...base,
              maxColors: Number(maxColors.value) || 14,
            });
      const elapsed = Math.round(performance.now() - started);
      currentSvg = result.svg;
      out.innerHTML = result.svg;
      report.textContent = JSON.stringify(result.report, null, 2);
      const r = result.report;
      status.textContent =
        `Macumba ${engine === "mono" ? "Mono" : "Color"} v${macumba.version()} · ` +
        `${r.commands} commands · ${r.svg_bytes} bytes · ` +
        `IoU ${Number(r.render_back_iou).toFixed(4)} · ${elapsed} ms, locally in your browser`;
      if (downloadUrl) URL.revokeObjectURL(downloadUrl);
      downloadUrl = URL.createObjectURL(
        new Blob([result.svg], { type: "image/svg+xml" }),
      );
      download.href = downloadUrl;
      download.download = currentFile.name.replace(/\.[^.]+$/, "") + ".svg";
      download.hidden = false;
      copy.hidden = false;
    } catch (error) {
      status.textContent = `Conversion failed: ${String(error)}`;
    }
  }

  function handle(file: File | undefined, fromUser = true): void {
    if (!file) return;
    if (fromUser) userProvided = true;
    currentFile = file;
    srcImg.src = URL.createObjectURL(file);
    srcImg.hidden = false;
    void convert();
  }

  async function loadSample(engine: Engine): Promise<void> {
    const sample =
      engine === "color"
        ? await import("./macumba-sample-color").then((m) => ({
            base64: m.macumbaColorSampleBase64,
            name: m.macumbaColorSampleName,
          }))
        : await import("./macumba-sample").then((m) => ({
            base64: m.macumbaSampleBase64,
            name: m.macumbaSampleName,
          }));
    if (userProvided) return;
    const binary = atob(sample.base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    handle(new File([bytes], sample.name, { type: "image/png" }), false);
  }

  fileInput.addEventListener("change", () => handle(fileInput.files?.[0]));
  drop.addEventListener("dragover", (event) => {
    event.preventDefault();
    drop.dataset.dragging = "true";
  });
  drop.addEventListener("dragleave", () => delete drop.dataset.dragging);
  drop.addEventListener("drop", (event) => {
    event.preventDefault();
    delete drop.dataset.dragging;
    handle(event.dataTransfer?.files[0]);
  });
  // No separate file field: the original/SVG block itself is the drop
  // target, and clicking it opens the file picker as a bonus.
  drop.addEventListener("click", () => fileInput.click());
  engineSelect.addEventListener("change", () => {
    syncOptions();
    // Without a user file, each engine shows its own sample.
    if (userProvided) void convert();
    else void loadSample(engineSelect.value as Engine);
  });
  versionSelect.addEventListener("change", () => void convert());
  for (const control of [canvasSize, padding, cleanup, maxColors, preserveFraming]) {
    control.addEventListener("change", () => {
      syncOptions();
      void convert();
    });
  }
  copy.addEventListener("click", () => {
    void navigator.clipboard.writeText(currentSvg).then(() => {
      copy.textContent = "Copied";
      setTimeout(() => (copy.textContent = "Copy SVG"), 1500);
    });
  });
  syncOptions();

  // Load the vendored sample (miner, crystal, lanterns — black-on-white
  // and white-on-black zones) so the demo converts something immediately,
  // unless the visitor already dropped their own file meanwhile.
  status.textContent = "Loading sample…";
  void loadSample("mono").catch((error) => {
    if (!currentFile) {
      status.textContent = `Sample failed to load: ${String(error)}`;
    }
  });
}
