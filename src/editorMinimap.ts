import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view';
import { Facet } from '@codemirror/state';
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { highlightTree } from '@lezer/highlight';
import { minimapHighlighting, syntaxColorPrecedence } from './editorHighlighting';
import { defaultMinimapLines, type MinimapLines } from './minimapPreferences';

export const minimapLineLimit = Facet.define<MinimapLines, MinimapLines>({
  combine: values => values[0] ?? defaultMinimapLines,
});

export const editorMinimap = ViewPlugin.fromClass(class {
  private readonly map = document.createElement('div');
  private readonly canvas = document.createElement('canvas');
  private readonly viewport = document.createElement('div');
  private readonly resize = new ResizeObserver(() => this.schedule());
  private frame = 0;
  private redraw = true;
  private scale = 0;
  private windowTop = 0;
  private scrollPerPixel = 0;
  private dragStart = { y: 0, scrollTop: 0, scrollPerPixel: 0 };

  constructor(private readonly view: EditorView) {
    this.map.className = 'editor-minimap';
    this.map.setAttribute('aria-hidden', 'true');
    this.viewport.className = 'editor-minimap-viewport';
    this.map.append(this.canvas, this.viewport);
    view.dom.after(this.map);
    this.resize.observe(this.map);
    this.resize.observe(view.scrollDOM);
    view.scrollDOM.addEventListener('scroll', this.schedule, { passive: true });
    this.map.addEventListener('pointerdown', this.startDrag);
    this.map.addEventListener('pointermove', this.drag);
    this.map.addEventListener('wheel', this.wheel, { passive: false });
    this.schedule();
  }

  update(update: ViewUpdate) {
    if (update.geometryChanged || syntaxTree(update.startState) !== syntaxTree(update.state) || update.transactions.some(tr => tr.reconfigured)) {
      this.redraw = true;
      this.schedule();
    }
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.resize.disconnect();
    this.view.scrollDOM.removeEventListener('scroll', this.schedule);
    this.map.remove();
  }

  private schedule = () => {
    if (!this.frame) this.frame = requestAnimationFrame(this.render);
  };

  private render = () => {
    this.frame = 0;
    const width = this.map.clientWidth;
    const height = this.map.clientHeight;
    if (!width || !height) return;

    const { scrollDOM, documentPadding, defaultLineHeight } = this.view;
    const { scrollHeight, clientHeight, scrollTop } = scrollDOM;
    const lineLimit = this.view.state.facet(minimapLineLimit);
    const limit = lineLimit === 'all' ? Infinity : Number(lineLimit);
    const windowHeight = this.view.state.doc.lines <= limit ? scrollHeight
      : Math.min(scrollHeight, Math.max(limit * defaultLineHeight, clientHeight + defaultLineHeight));
    const scale = Math.min(4 / defaultLineHeight, height / windowHeight);
    const scrollRange = scrollHeight - clientHeight;
    const scrollProgress = scrollRange > 0 ? scrollTop / scrollRange : 0;
    // Move the window and its thumb proportionally so dragging can reach either end of the file.
    const windowTop = scrollProgress * (scrollHeight - windowHeight);
    const thumbTravel = (windowHeight - clientHeight) * scale;
    this.scrollPerPixel = thumbTravel > 0 ? scrollRange / thumbTravel : 0;
    const ratio = window.devicePixelRatio;
    const pixelWidth = Math.round(width * ratio);
    const pixelHeight = Math.round(height * ratio);
    if (this.redraw || windowTop !== this.windowTop || scale !== this.scale || this.canvas.width !== pixelWidth || this.canvas.height !== pixelHeight) {
      this.canvas.width = pixelWidth;
      this.canvas.height = pixelHeight;
      this.redraw = false;
      this.paint(width, windowHeight * scale, windowTop, documentPadding.top, scale, ratio);
    }
    this.scale = scale;
    this.windowTop = windowTop;
    this.viewport.style.height = `${clientHeight * scale}px`;
    this.viewport.style.transform = `translateY(${(scrollTop - windowTop) * scale}px)`;
  };

  private paint(width: number, height: number, windowTop: number, padding: number, scale: number, ratio: number) {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const { state } = this.view;
    const { doc } = state;
    const tab = ' '.repeat(state.tabSize);
    const step = Math.max(1, this.view.defaultLineHeight * scale);
    const maxChars = Math.ceil(width / 2);
    const style = getComputedStyle(this.map);
    const baseColor = style.color;
    const palette = new Map(syntaxColorPrecedence.map(token => [token, style.getPropertyValue(token).trim()]));
    ctx.scale(ratio, ratio);
    ctx.font = `${Math.min(3.5, step + 1)}px Consolas, monospace`;
    ctx.textBaseline = 'top';

    // Sample visual lines at the minimap's resolution so drawing stays bounded on large files.
    const rows: { from: number; to: number; y: number }[] = [];
    let lastLine = -1;
    for (let y = Math.max(0, (padding - windowTop) * scale); y + step / 2 < height; y += step) {
      const block = this.view.lineBlockAtHeight(windowTop + (y + step / 2) / scale - padding);
      if (block.from === lastLine) continue;
      lastLine = block.from;
      const line = doc.lineAt(block.from);
      if (line.length) rows.push({ from: line.from, to: Math.min(line.to, line.from + maxChars), y });
    }
    if (!rows.length) return;

    let rowIndex = 0;
    let position = rows[0].from;
    let x = 5;
    const paintUntil = (end: number, color: string) => {
      ctx.fillStyle = color;
      for (let row = rows[rowIndex]; row && position < end; row = rows[rowIndex]) {
        const to = Math.min(row.to, end);
        const text = doc.sliceString(position, to).replaceAll('\t', tab);
        ctx.fillText(text, x, row.y);
        if (to === row.to) {
          position = rows[++rowIndex]?.from ?? doc.length;
          x = 5;
        } else {
          position = to;
          x += ctx.measureText(text).width;
        }
      }
    };

    // Give short files a small parsing budget. For large files, reuse the parser's background progress.
    const tree = (doc.length <= 100_000 ? ensureSyntaxTree(state, doc.length, 5) : null) ?? syntaxTree(state);
    const end = rows[rows.length - 1].to;
    highlightTree(tree, minimapHighlighting, (from, to, classes) => {
      if (position >= to) return;
      paintUntil(from, baseColor);
      if (position >= to) return;
      const tokens = classes.split(' ');
      const token = syntaxColorPrecedence.find(color => tokens.includes(color));
      paintUntil(to, palette.get(token ?? '') || baseColor);
    }, rows[0].from, Math.min(end, tree.length));
    paintUntil(end, baseColor);
  }

  private startDrag = (event: PointerEvent) => {
    if (event.button !== 0 || !event.isPrimary || !this.scrollPerPixel) return;
    event.preventDefault();
    const scroller = this.view.scrollDOM;
    const { scrollTop, clientHeight } = scroller;
    const target = this.windowTop + (event.clientY - this.map.getBoundingClientRect().top) / this.scale;
    if (target < scrollTop || target >= scrollTop + clientHeight) scroller.scrollTop = target - clientHeight / 2;
    this.dragStart = { y: event.clientY, scrollTop: scroller.scrollTop, scrollPerPixel: this.scrollPerPixel };
    this.map.setPointerCapture(event.pointerId);
  };

  private drag = (event: PointerEvent) => {
    if (!this.map.hasPointerCapture(event.pointerId)) return;
    const { y, scrollTop, scrollPerPixel } = this.dragStart;
    this.view.scrollDOM.scrollTop = scrollTop + (event.clientY - y) * scrollPerPixel;
  };

  private wheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.metaKey || !event.deltaY) return;
    const { scrollDOM, defaultLineHeight } = this.view;
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? defaultLineHeight
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? scrollDOM.clientHeight : 1;
    scrollDOM.scrollTop += event.deltaY * unit;
    event.preventDefault();
  };
});
