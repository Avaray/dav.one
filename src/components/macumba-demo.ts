// Client-side Macumba demo logic. Framework-agnostic: the Astro component
// renders the markup, this script wires it up and lazy-loads the WASM
// module only when a conversion runs. The binary is vendored as base64
// (macumba-wasm.ts) until the `macumba` npm package is published.
// The browser decodes the image via Canvas; nothing is uploaded.

type Engine = "mono" | "color";

interface MacumbaModule {
  default: (input?: unknown) => Promise<unknown>;
  convertMono: (
    rgba: Uint8Array,
    width: number,
    height: number,
    config?: Record<string, unknown>,
  ) => { svg: string; report: Record<string, unknown> };
  convertColor: (
    rgba: Uint8Array,
    width: number,
    height: number,
    config?: Record<string, unknown>,
  ) => { svg: string; report: Record<string, unknown> };
  version: () => string;
}

let modulePromise: Promise<MacumbaModule> | null = null;

function loadMacumba(): Promise<MacumbaModule> {
  modulePromise ??= (async () => {
    const [glue, { macumbaWasmBase64 }] = await Promise.all([
      import("./macumba-glue.js"),
      import("./macumba-wasm"),
    ]);
    const mod = glue as unknown as MacumbaModule;
    const binary = atob(macumbaWasmBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    await mod.default({ module_or_path: bytes });
    return mod;
  })();
  return modulePromise;
}

function el<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`Macumba demo: missing ${selector}`);
  return found;
}

export function initMacumbaDemo(root: HTMLElement): void {
  const drop = el<HTMLElement>(root, "[data-macumba-drop]");
  const fileInput = el<HTMLInputElement>(root, "[data-macumba-file]");
  const engineSelect = el<HTMLSelectElement>(root, "[data-macumba-engine]");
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
  const srcImg = el<HTMLImageElement>(root, "[data-macumba-src]");
  const out = el<HTMLElement>(root, "[data-macumba-out]");
  const status = el<HTMLElement>(root, "[data-macumba-status]");
  const report = el<HTMLElement>(root, "[data-macumba-report]");
  const download = el<HTMLAnchorElement>(root, "[data-macumba-download]");
  const copy = el<HTMLButtonElement>(root, "[data-macumba-copy]");

  let currentFile: File | null = null;
  let currentSvg = "";
  let downloadUrl: string | null = null;

  const syncOptions = () => {
    const engine = engineSelect.value as Engine;
    monoOptions.hidden = engine !== "mono";
    colorOptions.hidden = engine !== "color";
  };

  async function convert(): Promise<void> {
    if (!currentFile) return;
    const engine = engineSelect.value as Engine;
    status.textContent = "Casting…";
    try {
      const macumba = await loadMacumba();
      const bitmap = await createImageBitmap(currentFile);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas 2D is not available");
      ctx.drawImage(bitmap, 0, 0);
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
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

  function handle(file: File | undefined): void {
    if (!file) return;
    currentFile = file;
    srcImg.src = URL.createObjectURL(file);
    srcImg.hidden = false;
    void convert();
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
  drop.addEventListener("click", (event) => {
    if (event.target === drop) fileInput.click();
  });
  for (const control of [engineSelect, canvasSize, padding, cleanup, maxColors, preserveFraming]) {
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
}
